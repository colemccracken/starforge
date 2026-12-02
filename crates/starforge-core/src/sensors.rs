//! A sensor footprint is sampled at the simulation tick. Contacts are remembered
//! separately from current ownership and live transit visibility.
use crate::{GameSession, PlayerId, TerritoryState, TransitState, orbit};

type Point = (i64, i64);

pub(crate) struct Sensors {
    centers: Vec<Point>,
    radius: u32,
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

    pub(crate) fn sensors(&self, viewer: PlayerId) -> Option<Sensors> {
        let radius = self.config().balance.skirmish.as_ref()?.sensor_radius;
        let centers = self
            .state()
            .locations
            .iter()
            .filter(|l| l.controller == Some(viewer) && l.territory == TerritoryState::Owned)
            .filter_map(|l| self.position_at(l.location_id, self.current_tick().0))
            .collect();
        Some(Sensors { centers, radius })
    }

    pub(crate) fn sees_body(&self, sensors: &Sensors, id: u32) -> bool {
        self.position_at(id, self.current_tick().0)
            .is_some_and(|p| sensors.contains(p))
    }

    pub(crate) fn sees_craft(&self, sensors: &Sensors, transit: &TransitState) -> bool {
        let Some(a) = self.position_at(transit.origin_id, transit.depart_tick.0) else {
            return false;
        };
        let Some(b) = self.position_at(transit.destination_id, transit.eta_tick.0) else {
            return false;
        };
        // Quadratic transfer, bowed away from the star by 16% of the chord,
        // matching the browser map. Keep fractional progress in fixed point.
        let span = transit
            .eta_tick
            .0
            .saturating_sub(transit.depart_tick.0)
            .max(1);
        let elapsed = self
            .current_tick()
            .0
            .saturating_sub(transit.depart_tick.0)
            .min(span);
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
        sensors.contains((
            coordinate(a.0, b.0, normal.0),
            coordinate(a.1, b.1, normal.1),
        ))
    }
}

impl Sensors {
    fn contains(&self, p: Point) -> bool {
        self.centers.iter().any(|&c| {
            let dx = i128::from(c.0) - i128::from(p.0);
            let dy = i128::from(c.1) - i128::from(p.1);
            dx * dx + dy * dy <= i128::from(self.radius).pow(2)
        })
    }
}
