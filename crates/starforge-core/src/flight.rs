//! Deterministic orbital transfers. Positions, velocities and accelerations use
//! thousandths of an orbital unit so a slow orbit keeps its tangential motion.
use crate::{
    TransitKind,
    config::TravelConfig,
    orbit::{Orbit, sin_mdeg},
};

const SCALE: i64 = 1000;

#[derive(Clone, Copy, Debug, Default)]
pub struct Motion {
    x: i64,
    y: i64,
    vx: i64,
    vy: i64,
    speed_bound: i64,
}

/// A satellite inherits every parent's velocity as well as its position.
pub fn motion(
    id: u32,
    tick: u64,
    count: usize,
    orbit: impl Fn(u32) -> Option<Orbit>,
) -> Option<Motion> {
    let mut id = id;
    let mut m = Motion::default();
    for _ in 0..count {
        let o = orbit(id)?;
        let angle = u64::from(o.angle(tick));
        let period = i64::from(o.period_ticks.max(1));
        let radius = i64::from(o.radius);
        let x = radius * sin_mdeg(angle + 90_000) / 1000;
        let y = radius * sin_mdeg(angle) / 1000;
        // Angular speed is 2π / period. Round only after rotating the radius.
        let speed = |r: i64| (i128::from(r) * 6_283_185 / (i128::from(period) * 1_000_000)) as i64;
        m.x += x;
        m.y += y;
        m.vx -= speed(y);
        m.vy += speed(x);
        // Covers the slope of the interpolated sine table and millidegree rounding.
        m.speed_bound += radius * 7_000 / period + radius / 40 + 4;
        let Some(parent) = o.parent else {
            return Some(m);
        };
        id = parent;
    }
    None
}

#[derive(Clone, Copy, Debug)]
pub struct Drive {
    flyby: bool,
    acceleration: i64,
}

impl TravelConfig {
    pub fn drive(&self, kind: &TransitKind, discount: u32) -> Option<Drive> {
        let (flyby, base) = match kind {
            TransitKind::Survey => (true, self.probe_acceleration),
            TransitKind::Claim | TransitKind::Fleet => (false, self.acceleration),
            _ => return None,
        };
        // Preserve time bonuses on a stationary route. Apply them to thrust
        // before solving so the earlier arrival has its own intercept.
        let percent = i64::from(100u32.saturating_sub(discount).max(1));
        Some(Drive {
            flyby,
            acceleration: i64::from(base.max(1)) * SCALE * 10000 / (percent * percent),
        })
    }
}

impl Drive {
    /// Earliest reachable whole tick. Do not assume reachability is monotone
    /// around a fast moving moon. Skip only provably unreachable early ticks.
    pub fn ticks(self, start: Motion, target: impl Fn(u32) -> Option<Motion>) -> Option<u32> {
        let initial = target(0)?;
        let k = if self.flyby { 2 } else { 4 };
        let dx = initial.x - start.x;
        let dy = initial.y - start.y;
        let distance = dx
            .saturating_mul(dx)
            .saturating_add(dy.saturating_mul(dy))
            .isqrt();
        // k * distance <= a*t² + b*t by the triangle inequality applied
        // to the first burn, including the movement of the destination.
        let b = if self.flyby {
            2 * (start.speed_bound + initial.speed_bound)
        } else {
            3 * start.speed_bound + 5 * initial.speed_bound
        };
        let a = self.acceleration;
        let earliest = (k * distance / a).isqrt() - (b + 2 * a - 1) / (2 * a);
        for ticks in earliest.max(1) as u32.. {
            let end = target(ticks)?;
            let t = i128::from(ticks);
            let limit = i128::from(a) * t * t;
            let within = |x: i128, y: i128| {
                x.abs() <= limit
                    && y.abs() <= limit
                    && (x * x + y * y) <= limit.saturating_mul(limit)
            };
            let (x, y) = (i128::from(end.x - start.x), i128::from(end.y - start.y));
            let (vx, vy) = (i128::from(start.vx), i128::from(start.vy));
            if self.flyby {
                if within(2 * (x - t * vx), 2 * (y - t * vy)) {
                    return Some(ticks);
                }
            } else {
                // Solve two equal-duration burns with continuous position and
                // velocity. Compare each required acceleration times t².
                let dx = t * i128::from(end.vx - start.vx);
                let dy = t * i128::from(end.vy - start.vy);
                let cx = 4 * (x - t * vx) - 2 * dx;
                let cy = 4 * (y - t * vy) - 2 * dy;
                if within(dx + cx, dy + cy) && within(dx - cx, dy - cy) {
                    return Some(ticks);
                }
            }
        }
        None
    }
}

/// Reconstruct a launched trajectory from its saved endpoints. No research
/// acquired after departure can change it. Evaluate the second burn backwards
/// from arrival so both endpoints and their velocities match exactly.
pub fn position(start: Motion, end: Motion, flyby: bool, elapsed: u64, span: u64) -> (i64, i64) {
    let t = i128::from(span.max(1));
    let e = i128::from(elapsed.min(span));
    let coordinate = |a: i64, b: i64, v: i64, w: i64| {
        let (a, b, v, w) = (i128::from(a), i128::from(b), i128::from(v), i128::from(w));
        let change = (w - v) * t;
        let bend = 4 * (b - a - v * t) - 2 * change;
        let value = if flyby {
            a + v * e + (b - a - v * t) * e * e / (t * t)
        } else if 2 * e <= t {
            a + v * e + (change + bend) * e * e / (2 * t * t)
        } else {
            let left = t - e;
            b - w * left + (change - bend) * left * left / (2 * t * t)
        };
        (value / i128::from(SCALE)) as i64
    };
    (
        coordinate(start.x, end.x, start.vx, end.vx),
        coordinate(start.y, end.y, start.vy, end.vy),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tenfold_distance_and_a_flyby() {
        let cfg = TravelConfig::default();
        let origin = Motion::default();
        let ticks = |d, kind| {
            cfg.drive(&kind, 0)
                .unwrap()
                .ticks(origin, |_| {
                    Some(Motion {
                        x: d * SCALE,
                        ..origin
                    })
                })
                .unwrap()
        };
        for kind in [TransitKind::Fleet, TransitKind::Claim] {
            assert_eq!(ticks(1, kind.clone()), 2);
            assert_eq!(ticks(100, kind.clone()), 20);
            assert_eq!(ticks(1000, kind.clone()), 64);
            assert_eq!(ticks(3600, kind), 120);
        }
        assert_eq!(ticks(100, TransitKind::Survey), 5);
        assert_eq!(ticks(1, TransitKind::Survey), 1);
    }
    #[test]
    fn arrival_velocity_and_direction_change_the_first_reachable_tick() {
        let cfg = TravelConfig::default();
        let travel = |v: i64| {
            cfg.drive(&TransitKind::Fleet, 0)
                .unwrap()
                .ticks(Motion::default(), |t| {
                    Some(Motion {
                        x: (100 + i64::from(t) * v) * SCALE,
                        vx: v * SCALE,
                        speed_bound: v.abs() * SCALE,
                        ..Default::default()
                    })
                })
                .unwrap()
        };
        assert!(travel(-4) < travel(0));
        assert!(travel(0) < travel(4));
    }

    #[test]
    fn midpoint_and_braking_in_a_moving_frame() {
        let start = Motion {
            vy: 2 * SCALE,
            ..Default::default()
        };
        let end = Motion {
            x: 100 * SCALE,
            y: 40 * SCALE,
            ..start
        };
        for (e, x) in [(0, 0), (4, 8), (10, 50), (16, 92), (20, 100)] {
            assert_eq!(position(start, end, false, e, 20), (x, 2 * e as i64));
        }
        assert_eq!(position(start, end, true, 10, 20), (25, 20));
    }
}
