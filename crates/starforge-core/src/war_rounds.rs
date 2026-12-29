//! One simultaneous volley. Both the live engagement and its forecast use this kernel.
use crate::{PlayerId, war::Forces};
use serde::{Deserialize, Serialize};

#[derive(
    Clone,
    Copy,
    Default,
    Debug,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    strum::EnumString,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum Stance {
    #[default]
    Steady,
    Press,
}
pub const ROUND_DAMAGE_PERCENT: u32 = 20;
pub const ROUT_RATIO: u32 = 3;
pub const MINIMUM_VOLLEY_LOSS: u32 = 1;

/// Defender holds equal effective firepower.
pub(crate) fn attacker_wins(attack: u64, defence: u64) -> bool {
    attack > defence
}

impl Stance {
    pub fn fire(self) -> u32 {
        if self == Self::Press { 135 } else { 100 }
    }
    pub fn exposure(self) -> u32 {
        if self == Self::Press { 125 } else { 100 }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    Orbit,
    Surface,
}
impl Stage {
    pub fn unit(self) -> crate::war::UnitKind {
        match self {
            Self::Orbit => crate::war::UnitKind::Warship,
            Self::Surface => crate::war::UnitKind::GroundForce,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BattleData {
    pub stage: Stage,
    // Ownership may change on the same tick as the battle report.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub relief: bool,
    #[serde(flatten)]
    pub losses: Option<Losses>,
}
#[derive(Clone, Copy, Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Losses {
    pub attacker_lost: u32,
    pub defender_lost: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Battle {
    pub stage: Stage,
    pub attacker: PlayerId,
    pub defender: PlayerId,
    // The expedition is stored here in orbit and on relief. An invading landing
    // draws directly from the besieging fleet so orbit, support and strikes agree.
    pub fleet: Forces,
    pub start: [u32; 2],
    pub stance: [Stance; 2],
    pub remainder: [u32; 2],
    pub next: u64,
    pub rounds: u32,
    pub last: Option<Losses>,
}

#[derive(Clone, Copy)]
pub(crate) struct Line {
    pub units: u32,
    pub unit: u32,
    pub fixed: u32,
    pub stance: Stance,
}
impl Line {
    pub fn strength(self) -> u32 {
        self.units
            .saturating_mul(self.unit)
            .saturating_add(self.fixed)
    }
    fn weight(self, other: Self) -> u64 {
        u64::from(self.stance.fire() * other.stance.exposure())
    }
    fn fire(self, other: Self) -> u64 {
        u64::from(self.strength()) * self.weight(other)
    }

    /// Damage in thousandths of an enemy unit, with the residue carried across rounds.
    pub fn hits(self, target: Self, carry: &mut u32) -> u32 {
        let damage = self.fire(target) * u64::from(ROUND_DAMAGE_PERCENT)
            / (1000 * u64::from(target.unit.max(1)));
        let amount = damage + u64::from(*carry);
        *carry = (amount % 1000) as u32;
        (amount / 1000).min(u64::from(target.units)) as u32
    }
}

#[derive(Clone, Copy)]
pub(crate) struct Exchange {
    pub lines: [Line; 2],
    pub remainder: [u32; 2],
}
impl Exchange {
    /// The stronger line inflicts at least one casualty. At threefold superiority
    /// the opposing line breaks. Fixed batteries fire through the final volley.
    pub fn volley(&mut self) -> (Losses, Option<bool>) {
        let [a, d] = self.lines;
        let power = [a.fire(d), d.fire(a)];
        let win = attacker_wins(power[0], power[1]);
        let winner = usize::from(!win);
        let loser = 1 - winner;
        let mut losses = [
            d.hits(a, &mut self.remainder[0]),
            a.hits(d, &mut self.remainder[1]),
        ];
        let weak = self.lines[loser];
        let strong = self.lines[winner];
        losses[loser] = losses[loser].max(MINIMUM_VOLLEY_LOSS).min(weak.units);
        if power[winner] >= u64::from(ROUT_RATIO) * power[loser] || d.units == 0 || a.units == 0 {
            losses[loser] = weak.units;
        }
        // Whole-unit rounding alone cannot reverse the stronger line. Preserve
        // just enough of it to keep its advantage for the next exchange.
        let left = weak.units - losses[loser];
        let terminal = left == 0 || d.units == 0 || a.units == 0;
        let required = if terminal {
            u32::from(strong.units > 0 && (win || strong.fixed == 0))
        } else {
            let remaining = Line {
                units: left,
                ..weak
            }
            .fire(strong);
            let required = (remaining + u64::from(win)).div_ceil(strong.weight(weak));
            required
                .saturating_sub(u64::from(strong.fixed))
                .div_ceil(u64::from(strong.unit.max(1))) as u32
        };
        losses[winner] = losses[winner].min(strong.units.saturating_sub(required));
        for (line, loss) in self.lines.iter_mut().zip(losses) {
            line.units -= loss;
        }
        (
            Losses {
                attacker_lost: losses[0],
                defender_lost: losses[1],
            },
            terminal.then_some(win),
        )
    }

    pub fn resolve(mut self) -> (bool, u32, Losses) {
        let start = self.lines;
        let mut rounds = 0;
        loop {
            rounds += 1;
            let (_, winner) = self.volley();
            if let Some(win) = winner {
                return (
                    win,
                    rounds,
                    Losses {
                        attacker_lost: start[0].units - self.lines[0].units,
                        defender_lost: start[1].units - self.lines[1].units,
                    },
                );
            }
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EngagementSide {
    pub id: PlayerId,
    pub units: u32,
    pub units_at_start: u32,
    pub strength: u32,
    pub fixed: u32,
    pub stance: Stance,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EngagementForecast {
    pub winner: String,
    pub ticks: u32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Engagement {
    pub stage: Stage,
    pub next_round_ticks: u32,
    pub round_ticks: u32,
    pub rounds: u32,
    pub attacker: EngagementSide,
    pub defender: EngagementSide,
    pub forecast: EngagementForecast,
    pub last_round: Option<Losses>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct RetreatOption {
    pub enabled: bool,
    pub reason: Option<String>,
    pub destination: Option<u32>,
    pub ticks: Option<u32>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct StanceOption {
    pub current: Stance,
    pub enabled: bool,
    pub reason: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct OrderOption {
    pub enabled: bool,
    pub reason: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ContestOptions {
    pub land: Option<OrderOption>,
    pub retreat: Option<RetreatOption>,
    pub stance: StanceOption,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn straight_fights_terminate_with_the_strength_verdict() {
        for a in 1..=20 {
            for d in 0..=20 {
                for fixed in [0, 12, 22, 44] {
                    for (au, du) in [(10, 10), (12, 20), (20, 12)] {
                        let x = Exchange {
                            lines: [
                                Line {
                                    units: a,
                                    unit: au,
                                    stance: Stance::Steady,
                                    fixed: 0,
                                },
                                Line {
                                    units: d,
                                    unit: du,
                                    fixed,
                                    stance: Stance::Steady,
                                },
                            ],
                            remainder: [0; 2],
                        };
                        let (win, rounds, _) = x.resolve();
                        assert_eq!(win, a * au > d * du + fixed);
                        assert!(rounds <= a + d + 1);
                        if a * au >= 3 * (d * du + fixed) {
                            assert_eq!(rounds, 1)
                        }
                    }
                }
            }
        }
    }
}
