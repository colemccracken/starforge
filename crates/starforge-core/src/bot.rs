//! Both personalities issue ordinary orders using only their own player frame.
use crate::{
    InfrastructureKind,
    config::BotTuning,
    frame::{Body, Command, ExpeditionOption, Frame, Infra, Resources},
    infrastructure_family_kinds,
};
use std::{cmp::Reverse, num::NonZeroU32};

pub fn decide(frame: &Frame, reaction_ticks: NonZeroU32) -> Option<Command> {
    decide_with(frame, BotTuning::easy(reaction_ticks))
}

pub fn decide_with(frame: &Frame, tuning: BotTuning) -> Option<Command> {
    if frame.r#match.outcome.is_some()
        || !frame
            .tick
            .is_multiple_of(u64::from(tuning.reaction_ticks.get()))
    {
        return None;
    }
    let families = || {
        frame.bodies.iter().flat_map(|body| {
            body.infrastructure
                .iter()
                .flatten()
                .map(move |infra| (body, infra))
        })
    };

    if let Some((body, infra)) = families().find(|(_, i)| {
        i.condition.as_deref() == Some("offline") && i.repair.as_ref().is_some_and(|o| o.enabled)
    }) {
        let kind = infrastructure_family_kinds()
            .iter()
            .find(|k| <&str>::from(*k) == infra.kind)?;
        return Some(Command::Repair {
            body: body.id,
            infra: kind.clone(),
        });
    }
    if frame.training_option.as_ref().is_some_and(|o| o.enabled) {
        return Some(Command::StartTraining);
    }

    // Once the reservation is covered, the outstanding limiter is territory.
    let requirement = frame
        .training_option
        .as_ref()
        .map(|o| o.required_throughput)
        .or_else(|| frame.training.as_ref().map(|r| r.required_throughput));
    let owns = |kind: &str| {
        frame
            .bodies
            .iter()
            .any(|b| b.intel == "owned" && b.kind == kind)
    };
    let needs_gas = !owns("gas_giant");
    let needs_rare = !owns("asteroid_cluster");
    let mut saving = false;
    if requirement.is_some_and(|needed| {
        frame
            .compute
            .throughput
            .saturating_sub(frame.compute.upkeep)
            < needed
    }) {
        let family = if frame.compute.energy < frame.compute.capacity {
            InfrastructureKind::EnergyProducer
        } else {
            InfrastructureKind::Datacenter
        };
        // Repairing a degraded contributor can restore the limiter sooner
        // than building a new level, particularly on a hazardous world.
        if let Some((body, _)) = families().find(|(b, i)| {
            b.connected == Some(true)
                && i.kind == <&str>::from(&family)
                && i.condition.as_deref() == Some("degraded")
                && i.repair.as_ref().is_some_and(|o| o.enabled)
        }) {
            return Some(Command::Repair {
                body: body.id,
                infra: family,
            });
        }
        if let Some(order) = upgrade(families(), family.clone()) {
            return Some(order);
        }
        saving = tuning.save_ticks > 0
            && families().any(|(_, i)| {
                i.kind == <&str>::from(&family)
                    && i.project.is_none()
                    && i.upgrade
                        .as_ref()
                        .is_some_and(|o| can_save(frame, &o.cost, tuning.save_ticks))
            });
    }

    let timely = |o: &ExpeditionOption| {
        o.window
            .as_ref()
            .is_none_or(|w| w.wait_ticks > tuning.window_patience)
    };
    let scarce = |body: &Body| {
        (needs_gas && body.kind == "gas_giant") || (needs_rare && body.kind == "asteroid_cluster")
    };
    let best = frame
        .bodies
        .iter()
        .filter_map(|b| {
            let claim = b.claim.as_ref().filter(|o| o.enabled);
            let pacify = b
                .pacify
                .as_ref()
                .filter(|o| o.enabled && tuning.array_bonus > 0);
            let option = claim.or(pacify)?;
            if !timely(option) || (saving && !scarce(b)) {
                return None;
            }
            let traits = b.traits.as_ref()?;
            let good_traits = [
                &traits.richness,
                &traits.energy_potential,
                &traits.build_capacity,
            ]
            .iter()
            .filter(|value| value.as_str() == "high")
            .count() as i64;
            let array = b.site.as_ref().is_some_and(|s| s.kind == "dormant_array");
            // Clearing the remnant takes a flight before the colony can launch.
            let travel = i64::from(option.ticks) * if claim.is_some() { 1 } else { 2 };
            let score = i64::from(tuning.scarce_bonus) * i64::from(scarce(b))
                + i64::from(tuning.trait_bonus) * good_traits
                + i64::from(tuning.array_bonus) * i64::from(array)
                - travel;
            Some((Reverse(score), b.id, claim.is_none()))
        })
        .min();
    if let Some((_, target, pacify)) = best {
        return Some(if pacify {
            Command::Pacify { target }
        } else {
            Command::Claim { target }
        });
    }
    let established = frame.bodies.iter().filter(|b| b.intel == "owned").count() >= 2;
    if let Some((_, _, target)) = frame
        .bodies
        .iter()
        .filter_map(|b| {
            b.survey
                .as_ref()
                .filter(|o| o.enabled && timely(o))
                .map(|o| {
                    let bonus = if established && scarce(b) {
                        tuning.survey_bonus
                    } else {
                        0
                    };
                    (i64::from(o.ticks) - i64::from(bonus), o.ticks, b.id)
                })
        })
        .min()
    {
        return Some(Command::Survey { target });
    }
    // Run 3: consider a raid on a surveyed rival contributor before mining.
    if saving {
        return None;
    }
    if tuning.training_buffer > 0 {
        // Keep the final reservation running through wear or a furnace downswing.
        if frame
            .training
            .as_ref()
            .is_some_and(|r| r.target_tier == frame.r#match.winning_tier)
        {
            if let Some((body, i)) =
                families().find(|(_, i)| i.repair.as_ref().is_some_and(|o| o.enabled))
            {
                let infra = infrastructure_family_kinds()
                    .iter()
                    .find(|k| <&str>::from(*k) == i.kind)?;
                return Some(Command::Repair {
                    body: body.id,
                    infra: infra.clone(),
                });
            }
            if frame.compute.free < tuning.training_buffer {
                return upgrade(
                    families(),
                    if frame.compute.energy < frame.compute.capacity {
                        InfrastructureKind::EnergyProducer
                    } else {
                        InfrastructureKind::Datacenter
                    },
                );
            }
            return None;
        }
    }
    upgrade(families(), InfrastructureKind::MiningSite)
}

fn upgrade<'a>(
    families: impl Iterator<Item = (&'a Body, &'a Infra)>,
    family: InfrastructureKind,
) -> Option<Command> {
    let (body, _) = families
        .filter(|(b, i)| {
            b.connected == Some(true)
                && i.kind == <&str>::from(&family)
                && i.condition.as_deref() != Some("offline")
                && i.upgrade.as_ref().is_some_and(|o| o.enabled)
        })
        .min_by_key(|(b, i)| (i.level, b.id))?;
    Some(Command::Upgrade {
        body: body.id,
        infra: family,
    })
}

fn can_save(frame: &Frame, cost: &Resources, ticks: u32) -> bool {
    let afford =
        |have: u32, rate: u32, need: u32| have.saturating_add(rate.saturating_mul(ticks)) >= need;
    afford(frame.stockpiles.common, frame.income.common, cost.common)
        && afford(
            frame.stockpiles.volatiles,
            frame.income.volatiles,
            cost.volatiles,
        )
        && afford(frame.stockpiles.rare, frame.income.rare, cost.rare)
}
