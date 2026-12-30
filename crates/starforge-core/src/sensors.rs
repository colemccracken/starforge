//! A sensor footprint is sampled at the simulation tick. Contacts are remembered
//! separately from current ownership and live transit visibility.
use crate::{GameSession, PlayerId, TerritoryState, TransitState, orbit};

type Point = (i64, i64);

pub(crate) struct Sensors {
    viewer: PlayerId,
    centers: Vec<(Point, u32)>,
}

impl GameSession {
    pub(crate) fn position_at(&self, id: u32, tick: u64) -> Option<Point> {
        orbit::position(id, tick, self.state().locations.len(), |id| {
            self.state()
                .locations
                .iter()
                .find(|l| l.location_id == id)?
                .orbit
        })
    }

    pub(crate) fn sensor_radius(&self, viewer: PlayerId, location: &crate::LocationState) -> u32 {
        let base = self
            .config()
            .balance
            .skirmish
            .as_ref()
            .map_or(0, |s| s.sensor_radius);
        let rules = self.config().balance.mind.as_ref();
        let Ok(p) = self.player_state(viewer) else {
            return base;
        };
        use crate::mind::Bonus;
        let mut radius = base;
        if location.economy.connected_to_empire {
            radius += p.agent_bonus(rules, crate::mind::AgentKind::ScoutDirector);
            if location.homeworld_of == Some(viewer) {
                radius += p.tech(rules, Bonus::HomeWatch);
            }
            if location.working_level(crate::InfrastructureKind::DefenseLattice) > 0 {
                radius += p.tech(rules, Bonus::LatticeSensors);
            }
        }
        if self.config().balance.friction.is_none() || location.economy.connected_to_empire {
            radius += p.tech(rules, Bonus::SensorsAndIntelligence);
        }
        radius
    }

    pub(crate) fn sensors(&self, viewer: PlayerId) -> Option<Sensors> {
        self.config().balance.skirmish.as_ref()?;
        let centers = self
            .state()
            .locations
            .iter()
            .filter(|l| l.controller == Some(viewer) && l.territory == TerritoryState::Owned)
            .filter_map(|l| {
                Some((
                    self.position_at(l.location_id, self.current_tick().0)?,
                    self.sensor_radius(viewer, l),
                ))
            })
            .collect();
        Some(Sensors { centers, viewer })
    }

    pub(crate) fn sees_body(&self, sensors: &Sensors, id: u32) -> bool {
        self.position_at(id, self.current_tick().0)
            .is_some_and(|p| sensors.contains(p, 1))
    }

    pub(crate) fn sees_craft(&self, sensors: &Sensors, transit: &TransitState) -> bool {
        let war = self
            .config()
            .balance
            .war()
            .filter(|_| transit.kind == crate::TransitKind::Fleet);
        if war.is_some_and(|w| {
            self.location_state(transit.destination_id)
                .is_ok_and(|world| world.controller == Some(sensors.viewer))
                && transit.eta_tick.0.saturating_sub(self.current_tick().0)
                    <= u64::from(w.attack_warning)
        }) {
            return true;
        }
        // A fleet's drive plume is visible at four times normal sensor range.
        let signature = war.map_or(1, |w| w.fleet_signature);
        self.craft_position(transit)
            .is_some_and(|p| sensors.contains(p, signature))
    }

    fn craft_position(&self, transit: &TransitState) -> Option<Point> {
        let (origin, destination) = (transit.origin_id, transit.destination_id);
        let (depart, arrive) = (transit.depart_tick.0, transit.eta_tick.0);
        if matches!(
            transit.kind,
            crate::TransitKind::Survey | crate::TransitKind::Claim | crate::TransitKind::Fleet
        ) {
            let now = self.current_tick().0;
            if now < depart {
                return self.position_at(origin, now);
            }
            return Some(crate::flight::position(
                self.motion_at(origin, depart)?,
                self.motion_at(destination, arrive)?,
                transit.kind == crate::TransitKind::Survey,
                now - depart,
                arrive.saturating_sub(depart),
            ));
        }
        let a = self.position_at(origin, depart.min(self.current_tick().0))?;
        let b = self.position_at(destination, arrive)?;
        // Quadratic transfer, bowed away from the star by 16% of the chord,
        // matching the browser map. Keep fractional progress in fixed point.
        let span = arrive.saturating_sub(depart).max(1);
        let elapsed = self.current_tick().0.saturating_sub(depart).min(span);
        let t = (i128::from(elapsed) * 1000000 / i128::from(span)) as i64;
        let normal = (a.1 - b.1, b.0 - a.0);
        let dot = i128::from(a.0 + b.0) * i128::from(normal.0)
            + i128::from(a.1 + b.1) * i128::from(normal.1);
        let sign = if dot < 0 { -1 } else { 1 };
        let coordinate = |start: i64, end: i64, perpendicular: i64| {
            let bend =
                i128::from(32 * sign * perpendicular) * i128::from(t) * i128::from(1000000 - t);
            start + ((end - start) * t / 1000000) + (bend / 100000000000000) as i64
        };
        Some((
            coordinate(a.0, b.0, normal.0),
            coordinate(a.1, b.1, normal.1),
        ))
    }
}

impl Sensors {
    fn contains(&self, p: Point, signature: u32) -> bool {
        self.centers.iter().any(|&(c, radius)| {
            let dx = i128::from(c.0) - i128::from(p.0);
            let dy = i128::from(c.1) - i128::from(p.1);
            dx * dx + dy * dy <= (i128::from(radius) * i128::from(signature)).pow(2)
        })
    }
}
