//! Circular orbits in orbital units and millidegrees. All rounding is integer.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Orbit {
    pub parent: Option<u32>,
    pub radius: u32,
    pub phase_mdeg: u32,
    pub period_ticks: u32,
}

// sin(0..=90 degrees), scaled by one million. Interpolate between samples.
const QUARTER: [i64; 91] = [
    0, 17452, 34899, 52336, 69756, 87156, 104528, 121869, 139173, 156434, 173648, 190809, 207912,
    224951, 241922, 258819, 275637, 292372, 309017, 325568, 342020, 358368, 374607, 390731, 406737,
    422618, 438371, 453990, 469472, 484810, 500000, 515038, 529919, 544639, 559193, 573576, 587785,
    601815, 615661, 629320, 642788, 656059, 669131, 681998, 694658, 707107, 719340, 731354, 743145,
    754710, 766044, 777146, 788011, 798636, 809017, 819152, 829038, 838671, 848048, 857167, 866025,
    874620, 882948, 891007, 898794, 906308, 913545, 920505, 927184, 933580, 939693, 945519, 951057,
    956305, 961262, 965926, 970296, 974370, 978148, 981627, 984808, 987688, 990268, 992546, 994522,
    996195, 997564, 998630, 999391, 999848, 1000000,
];
pub(crate) fn sin_mdeg(angle: u64) -> i64 {
    let angle = angle % 360_000;
    let half = angle % 180_000;
    let quarter = half.min(180_000 - half);
    let i = (quarter / 1000) as usize;
    let frac = (quarter % 1000) as i64;
    let value = QUARTER[i] + (QUARTER[(i + 1).min(90)] - QUARTER[i]) * frac / 1000;
    if angle >= 180_000 { -value } else { value }
}

impl Orbit {
    pub fn angle(self, tick: u64) -> u32 {
        let period = u64::from(self.period_ticks.max(1));
        ((u64::from(self.phase_mdeg) + 360_000 * (tick % period) / period) % 360_000) as u32
    }
    pub fn offset(self, tick: u64) -> (i64, i64) {
        let angle = u64::from(self.angle(tick));
        let scale = |v| i64::from(self.radius) * v / 1_000_000;
        (scale(sin_mdeg(angle + 90_000)), scale(sin_mdeg(angle)))
    }
}

/// The depth bound also rejects cyclic or missing parent references in saved games.
pub fn position(
    id: u32,
    tick: u64,
    body_count: usize,
    orbit: impl Fn(u32) -> Option<Orbit>,
) -> Option<(i64, i64)> {
    let mut next = id;
    let (mut x, mut y) = (0, 0);
    for _ in 0..body_count {
        let body = orbit(next)?;
        let offset = body.offset(tick);
        x += offset.0;
        y += offset.1;
        match body.parent {
            None => return Some((x, y)),
            Some(parent) => next = parent,
        }
    }
    None
}

pub fn distance(a: (i64, i64), b: (i64, i64)) -> u32 {
    let dx = u128::from(a.0.abs_diff(b.0));
    let dy = u128::from(a.1.abs_diff(b.1));
    // Rust's integer square root returns floor(sqrt(n)).
    (dx * dx)
        .saturating_add(dy * dy)
        .isqrt()
        .min(u128::from(u32::MAX)) as u32
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn quadrants_wrap_and_parent_offsets() {
        let orbit = Orbit {
            parent: None,
            radius: 1000,
            phase_mdeg: 0,
            period_ticks: 360,
        };
        for (tick, pos) in [
            (0, (1000, 0)),
            (45, (707, 707)),
            (90, (0, 1000)),
            (180, (-1000, 0)),
            (270, (0, -1000)),
            (360, (1000, 0)),
        ] {
            assert_eq!(orbit.offset(tick), pos);
        }
        let moon = Orbit {
            parent: Some(1),
            radius: 40,
            phase_mdeg: 90_000,
            ..orbit
        };
        assert_eq!(
            position(2, 0, 2, |id| Some(if id == 2 { moon } else { orbit })),
            Some((1000, 40))
        );
        assert_eq!(distance((3, 4), (0, 0)), 5);
        assert_eq!(distance((2, 2), (0, 0)), 2);
    }
}
