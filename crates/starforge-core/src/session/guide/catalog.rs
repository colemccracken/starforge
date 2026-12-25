use super::*;
use crate::{
    balance::*, bot, escalation::*, frame::MatchMode, mind::scout_interval, mining, state, war::*,
};
use InfrastructureKind as K;

fn node(id: &str, kind: &str, tier: u8, requires: &[&str], solo: bool, details: Value) -> Value {
    let mut row = json!({"id":id,"kind":kind,"tier":tier,"requires":requires,"solo":solo});
    row.as_object_mut()
        .unwrap()
        .extend(details.as_object().unwrap().clone());
    row
}
fn research_id(track: Track, level: usize) -> String {
    format!("{}_{level}", <&str>::from(track))
}

impl GameSession {
    fn installation_rules(&self, k: &K) -> Value {
        let b = &self.config.balance;
        let w = b.war();
        let ord = b.friction.as_ref().and_then(|f| f.ordnance.as_ref());
        let caps: BTreeMap<_, _> = [
            LocationKind::HabitablePlanet,
            LocationKind::GasGiant,
            LocationKind::AsteroidCluster,
            LocationKind::VolcanicWorld,
            LocationKind::IceWorld,
            LocationKind::BarrenWorld,
            LocationKind::Moon,
        ]
        .iter()
        .map(|world| (<&str>::from(world), b.level_cap(world, k)))
        .collect();
        let cap = *caps.values().max().unwrap();
        let quote = |level| b.construction(k, BuildCapacity::Standard, false, 0, level);
        let mut requires = vec![];
        let mut datacenter = None;
        let tier = match k {
            K::ShipyardRing | K::MilitaryWorks => ANALYTICAL,
            K::StrategicArsenal => {
                requires.extend(["strategic_ordnance_1", "datacenter"]);
                datacenter = Some(ARSENAL_DATACENTER);
                STRATEGIC
            }
            K::AscensionComplex => {
                requires.push("datacenter");
                datacenter = b.mind.as_ref().map(|m| m.complex_datacenter);
                TRANSCENDENT
            }
            _ => 1,
        };
        let effect = match k {
            K::MiningSite => {
                json!({"marginal_percent":b.mind.as_ref().map_or(100,|m|m.mine_marginal_percent)})
            }
            K::EnergyProducer => json!({"energy":state::ENERGY_PER_LEVEL}),
            K::Datacenter => json!({"capacity":state::CAPACITY_PER_LEVEL}),
            K::GroundDefenseSite => {
                json!({"surface_strength":b.conflict().unwrap().garrison_per_level,"interception_level_interval":GROUND_LEVELS_PER_INTERCEPT})
            }
            K::DefenseLattice => {
                json!({"orbital_strength":w.unwrap().lattice,"interception":LATTICE_INTERCEPTION})
            }
            K::SensorArray => json!({"range":w.unwrap().sensor}),
            K::ComputePlatform => json!({"capacity":w.unwrap().capacity}),
            K::HarvestPlatform => {
                json!({"common":w.unwrap().harvest,"volatiles":w.unwrap().harvest,"gas_giant_volatile_multiplier":state::GAS_HARVEST_MULTIPLIER})
            }
            K::ShipyardRing => json!({"warship_support":w.unwrap().warship.support}),
            K::MilitaryWorks => json!({"ground_force_support":w.unwrap().ground_force.support}),
            K::StrategicArsenal => json!({"warhead_capacity":ord.unwrap().capacity_per_level}),
            K::AscensionComplex => json!({"ascension_sites":1}),
        };
        let levels: Vec<_> = (1..=cap)
            .map(|level| {
                let q = quote(level);
                json!({
                    "level": level, "cost": Resources::from(&q.cost),
                    "cost_multiplier": b.construction_factor(k, level), "ticks": q.duration_ticks
                })
            })
            .collect();
        let foundation_cap = (*k == K::Datacenter)
            .then(|| b.skirmish.as_ref()?.foundation_datacenter_cap)
            .flatten();
        node(
            <&str>::from(k),
            "installation",
            tier,
            &requires,
            *k != K::StrategicArsenal,
            json!({
                "placement": if k.orbital() {"orbital"} else {"surface"},
                "max_level": cap, "world_caps": caps, "levels": levels,
                "datacenter_level": datacenter, "effect": effect, "foundation_cap": foundation_cap
            }),
        )
    }

    pub fn guide_rules(&self, mode: MatchMode) -> Value {
        let b = &self.config.balance;
        let sk = b.skirmish.as_ref();
        let w = b.war();
        let ord = b.friction.as_ref().and_then(|f| f.ordnance.as_ref());
        let mut unlocks: Vec<_> = b
            .buildable
            .as_deref()
            .unwrap_or(crate::buildable_infrastructure_kinds())
            .iter()
            .map(|k| self.installation_rules(k))
            .collect();
        let mut tiers = vec![];
        for tier in 1..=b.final_tier {
            let training = (tier > 1).then(|| {
                let run = b.training(tier, 0);
                let complex = tier == ASCENSION;
                let datacenter = if complex { 0 } else { b.training_datacenter_level(tier).max(1) };
                let requirement = if complex { "ascension_complex" } else { "datacenter" };
                let id = format!("train_{tier}");
                unlocks.push(node(&id, "training", tier - 1, &[requirement], true, json!({"target_tier": tier})));
                json!({
                    "cost": Resources::from(&self.training_cost(tier)), "throughput": run.required_throughput,
                    "ticks": run.required_ticks, "connected_worlds": run.minimum_worlds,
                    "datacenter_level": datacenter, "complex": complex
                })
            });
            tiers.push(json!({
                "tier": tier, "name": crate::frame::tier_name(tier), "benefits": self.model(tier).benefits,
                "training": training, "upkeep": b.upkeep_by_tier.get(usize::from(tier-1)).copied().unwrap_or(0),
                "efficiency_percent": b.mind.as_ref().map_or(0, |m| m.efficiency(tier))
            }));
        }
        if let Some(w) = w {
            for unit in UnitKind::ALL {
                let r = unit.rule(w);
                let factory = <&str>::from(&unit.factory());
                let id = <&str>::from(unit);
                let detail = json!({
                    "name": unit.name(), "factory": factory, "cost": Resources::from(&r.cost),
                    "ticks": r.ticks, "strength": r.strength, "support": r.support
                });
                unlocks.push(node(id, "unit", ANALYTICAL, &[factory], true, detail));
            }
        }
        if let Some(m) = &b.mind {
            for (&track, effects) in &m.tracks {
                for (index, (level, effect)) in m.levels.iter().zip(effects).enumerate() {
                    let tier = if track == Track::StrategicOrdnance {
                        level.tier.max(STRATEGIC)
                    } else {
                        level.tier
                    };
                    let previous = research_id(track, index);
                    let mut requires = vec!["datacenter"];
                    let parents: Vec<_> =
                        track.parents().iter().map(|&t| research_id(t, 1)).collect();
                    if index > 0 {
                        requires.push(&previous);
                    } else {
                        requires.extend(parents.iter().map(String::as_str));
                    }
                    let detail = json!({
                        "specialization": !parents.is_empty(),
                        "track": track, "name": track.name(), "level": index + 1, "ticks": level.ticks,
                        "throughput": level.throughput, "cost": Resources::from(&level.cost),
                        "effect": effect, "description": track.effect(*effect)
                    });
                    unlocks.push(node(
                        &research_id(track, index + 1),
                        "research",
                        tier,
                        &requires,
                        !matches!(track, Track::StrategicOrdnance | Track::SwarmTactics),
                        detail,
                    ));
                }
            }
            for (&role, r) in &m.agents {
                let effects: Vec<_> = (1..=b.final_tier)
                    .map(|tier| m.agent_strength(role, tier))
                    .collect();
                let tier = effects.iter().position(|e| *e > 0).unwrap() + 1;
                let probe_ticks = (role == AgentKind::ScoutDirector).then(|| {
                    effects
                        .iter()
                        .map(|&n| (n > 0).then(|| scout_interval(n)))
                        .collect::<Vec<_>>()
                });
                let detail = json!({
                    "name": role.name(), "throughput": r.throughput,
                    "effect_by_tier": effects, "probe_ticks_by_tier": probe_ticks
                });
                unlocks.push(node(
                    <&str>::from(role),
                    "agent",
                    tier as u8,
                    &[],
                    true,
                    detail,
                ));
            }
        }
        let mut order = |id, tier, requires: &[&str], solo, details| {
            unlocks.push(node(id, "order", tier, requires, solo, details))
        };
        for (id, kind, requires) in [
            ("survey", TransitKind::Survey, &[][..]),
            ("claim", TransitKind::Claim, &["survey"]),
            ("pacify", TransitKind::Pacification, &["survey"]),
            ("raid", TransitKind::Raid, &["survey"]),
        ] {
            if id == "pacify" && !b.allow_pacification || id == "raid" && b.conflict().is_none() {
                continue;
            }
            order(
                id,
                1,
                requires,
                id != "raid",
                json!({"cost":Resources::from(&b.expedition_cost(&kind))}),
            );
        }
        for id in ["upgrade", "repair", "recycle"] {
            order(id, 1, &[], true, json!({}));
        }
        order("set_mining", 1, &["mining_site"], true, json!({}));
        if b.mind.is_some() {
            order("cancel_training", 1, &[], true, json!({}));
            for id in ["retire_agent", "cancel_research"] {
                order(id, ANALYTICAL, &[], true, json!({}));
            }
        }
        if b.friction.is_some() {
            order("respond_incident", 1, &[], true, json!({}));
            order(
                "exchange",
                ANALYTICAL,
                &[],
                true,
                json!({"rate":crate::session::exchange::RATE}),
            );
        }
        if w.is_some() {
            order(
                "send_fleet",
                ANALYTICAL,
                &["warship", "survey"],
                true,
                json!({"cost":Resources::from(&b.expedition_cost(&TransitKind::Fleet))}),
            );
            order("cancel_units", ANALYTICAL, &[], true, json!({}));
            order(
                "land",
                ANALYTICAL,
                &["send_fleet", "ground_force"],
                false,
                json!({}),
            );
            for id in ["retreat", "assault", "set_stance"] {
                order(id, ANALYTICAL, &["send_fleet"], false, json!({}));
            }
        }
        if let Some(r) = ord {
            order(
                "build_warhead",
                STRATEGIC,
                &["strategic_arsenal"],
                false,
                json!({"cost":Resources::from(&r.cost),"ticks":r.build_ticks}),
            );
            order(
                "cancel_warhead",
                STRATEGIC,
                &["build_warhead"],
                false,
                json!({}),
            );
            for y in [StrikeYield::Cripple, StrikeYield::Destroy] {
                order(
                    <&str>::from(y),
                    STRATEGIC,
                    &[
                        "build_warhead",
                        "survey",
                        &research_id(Track::StrategicOrdnance, y.threshold() as usize),
                    ],
                    false,
                    json!({"command":"launch_strike","landed":y.threshold(),"description":y.effect()}),
                );
            }
        }
        let navigation = sk.zip(w).map(|(s, w)| {
            json!({
                "attack_warning": w.attack_warning,
                "fleet_signature": w.fleet_signature,
                "window_min": w.window_min,
                "window_percent": w.window_percent,
                "window_horizon": s.window_horizon,
                "window_sample": s.window_sample,
            "fleet_travel_multiplier": b.conflict().map_or(1, |c| c.assault_travel_multiplier)
            })
        });
        let battle = w.map(|w| {
            let stances = [Stance::Steady, Stance::Press].map(|s| {
                json!({
                    "id": s, "fire_percent": s.fire(), "exposure_percent": s.exposure()
                })
            });
            json!({
                "round_ticks": w.round_ticks,
                "damage_percent": ROUND_DAMAGE_PERCENT,
                "rout_ratio": ROUT_RATIO,
                "min_escort": MINIMUM_ESCORT,
                "min_volley_loss": MINIMUM_VOLLEY_LOSS,
                "tie_winner": if attacker_wins(1, 1) {"attacker"} else {"defender"},
                "stances": stances,
                "hold_ticks": w.hold,
                "pacification_ticks": w.pacification,
                "pacification_output_percent": 100 / state::PACIFICATION_DIVISOR,
                "pacification_strength_divisor": state::PACIFICATION_DIVISOR,
                "pacification_ground_defence": state::PACIFICATION_GROUND_DEFENCE
            })
        });
        let strike = ord.map(|r| json!({
            "cost": Resources::from(&r.cost), "ticks": r.build_ticks,
            "capacity_per_level": r.capacity_per_level, "warning_ticks": r.flight_warning,
            "travel_multiplier": STRIKE_FLIGHT_MULTIPLIER, "lattice_per_level": LATTICE_INTERCEPTION,
            "ground_level_interval": GROUND_LEVELS_PER_INTERCEPT,
            "intercepting_ground_levels": (1..=u32::from(MAX_INFRASTRUCTURE_LEVEL))
                .filter(|&level| interception(0,level,0,false) > interception(0,level-1,0,false))
                .collect::<Vec<_>>(), "ships_per_intercept": SHIPS_PER_INTERCEPT,
            "cripple_landed": StrikeYield::Cripple.threshold(), "destroy_landed": StrikeYield::Destroy.threshold(),
            "cripple_survivor_divisor": CRIPPLE_SURVIVOR_DIVISOR, "offline_repair_percent": OFFLINE_REPAIR_PERCENT
        }));
        json!({
            "mode": mode, "tick_seconds": self.config.tick_duration_secs,
            "tiers": tiers, "unlocks": unlocks, "travel": b.travel,
            "navigation": navigation, "battle": battle, "strike": strike,
            "production": {
                "energy_percent": ([EnergyPotential::Low, EnergyPotential::Moderate, EnergyPotential::High].map(state::energy_potential_modifier)),
                "capacity_percent": ([BuildCapacity::Constrained, BuildCapacity::Standard, BuildCapacity::Expansive].map(state::build_capacity_modifier)),
                "world_modifiers": b.world_roles.iter().map(|(world, role)| (
                    <&str>::from(world), json!({"energy_percent": role.energy_percent, "capacity_percent": role.capacity_percent, "claim_percent": role.claim_percent})
                )).collect::<BTreeMap<_,_>>()
            },
            "raid": b.conflict().map(|c| json!({
                "cost": Resources::from(&c.raid_cost), "strength": c.raid_strength, "cut_ticks": c.cut_ticks,
                "ascension_strength": b.mind.as_ref().map(|m|m.ascension_raid_strength)
            })),
            "sensors": sk.zip(w).map(|(s,w)| json!({
                "base": s.sensor_radius, "array_per_level": w.sensor,
                "track": Track::SensorsAndIntelligence, "agent": AgentKind::ScoutDirector
            })),
            "mining": {
                "base_half_units": {"low":mining::LOW, "medium":mining::MEDIUM, "high":mining::HIGH, "home":mining::HOME},
                "units_divisor": mining::HALF_UNITS, "off_focus_percent": mining::OFF_FOCUS_PERCENT,
                "retool_ticks": b.retool_ticks, "deep_vein_multiplier": b.deep_vein_multiplier
            },
            "recycling": {"refund_percent": b.recycle_refund_percent, "ticks": b.recycle_ticks},
            "bots": w.map(|_| json!({
                "easy_muster_tick": bot::EASY_MUSTER_TICK, "easy_lattice_level": bot::BASE_LATTICE_LEVEL,
                "easy_force": bot::EASY_FORCE, "aggressor_force": bot::AGGRESSOR_FORCE, "aggressor_limit": bot::AGGRESSOR_LIMIT
            })),
            "solo": {"rivals":0, "conquest":false, "strikes":false}
        })
    }
}
