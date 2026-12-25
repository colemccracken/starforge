use super::*;
use crate::mind::{AgentKind, Track};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Agent {
    pub deploy_order: Option<usize>,
    pub kind: AgentKind,
    pub name: String,
    pub active: bool,
    pub suspended: bool,
    pub throughput: u32,
    pub effect: String,
    pub next_effect: Option<String>,
    pub deploy: Availability,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Availability {
    pub enabled: bool,
    pub reason: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Research {
    pub projects: Vec<ResearchProject>,
    pub active: Option<ResearchProject>,
    pub tracks: Vec<ResearchTrack>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResearchProject {
    pub track: Track,
    pub target_level: u8,
    pub progress_ticks: u32,
    pub required_ticks: u32,
    pub throughput: u32,
    pub paused: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResearchTrack {
    pub kind: Track,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub parents: Vec<Track>,
    pub name: String,
    pub level: u8,
    pub max_level: u8,
    pub effect: Option<String>,
    pub next: Option<ResearchOption>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResearchOption {
    pub cost: Resources,
    pub ticks: u32,
    pub throughput: u32,
    pub effect: String,
    pub enabled: bool,
    pub reason: Option<String>,
}

impl GameSession {
    pub(crate) fn model(&self, tier: u8) -> Model {
        let balance = &self.config().balance;
        let benefits = |tier: u8| {
            let Some(m) = &balance.mind else {
                return vec![];
            };
            match tier {
                1 => vec!["Survey, settle, build and train.".into()],
                2 => vec![
                    "Deploy agents and research level 1 technologies.".into(),
                    "Build shipyards and military works to raise fleets.".into(),
                    format!(
                        "Build datacenters above level {}.",
                        balance
                            .skirmish
                            .as_ref()
                            .and_then(|s| s.foundation_datacenter_cap)
                            .unwrap_or(2)
                    ),
                ],
                3 => vec![
                    format!("Power and capacity increase by {}%.", m.efficiency(tier)),
                    "Stronger agents and level 2 research.".into(),
                ],
                4 => vec![
                    format!(
                        "Power and capacity increase by {}%. Agents operate at full strength.",
                        m.efficiency(tier)
                    ),
                    format!(
                        "Build an ascension complex at a level {} datacenter and begin ascension.",
                        m.complex_datacenter
                    ),
                ],
                5 => vec!["Completing ascension wins the match.".into()],
                _ => vec![],
            }
        };
        Model {
            tier,
            tier_name: tier_name(tier),
            benefits: benefits(tier),
            next_benefits: if tier < balance.final_tier {
                benefits(tier + 1)
            } else {
                vec![]
            },
        }
    }

    pub(super) fn agent_catalog(&self, p: &PlayerState) -> Vec<Agent> {
        let Some(rules) = &self.config().balance.mind else {
            return vec![];
        };
        rules
            .agents
            .iter()
            .map(|(&kind, rule)| {
                let assigned = p.agents.iter().find(|a| a.role == <&str>::from(kind));
                let strength = rules.agent_strength(kind, p.model_tier);
                let next = rules.agent_strength(kind, p.model_tier + 1);
                let reason = self.agent_blocker(p, kind).map(|e| e.message);
                Agent {
                    deploy_order: p
                        .agents
                        .iter()
                        .position(|a| a.role == <&str>::from(kind))
                        .map(|i| i + 1),
                    kind,
                    name: kind.name().into(),
                    active: assigned.is_some(),
                    suspended: assigned.is_some_and(|a| a.suspended),
                    throughput: rule.throughput,
                    effect: kind.effect(strength),
                    next_effect: (strength != next
                        && p.model_tier < self.config().balance.final_tier)
                        .then(|| kind.effect(next)),
                    deploy: Availability {
                        enabled: reason.is_none(),
                        reason,
                    },
                }
            })
            .collect()
    }

    pub(super) fn research_catalog(&self, p: &PlayerState) -> Option<Research> {
        let rules = self.config().balance.mind.as_ref()?;
        let projects: Vec<_> = p
            .research
            .projects
            .iter()
            .filter_map(|r| {
                Some(ResearchProject {
                    track: r.branch.track()?,
                    target_level: r.target_level,
                    progress_ticks: r.progress_ticks,
                    required_ticks: r.required_ticks,
                    throughput: r.required_research_throughput,
                    paused: r.paused,
                })
            })
            .collect();
        let tracks = rules
            .tracks
            .iter()
            .map(|(&kind, values)| {
                let level = p.research.level_for(ResearchBranch::Technology(kind));
                let next = self.research_rule(kind, level + 1).ok().map(|(rule, n)| {
                    let reason = self.research_blocker(p, kind, level + 1).map(|e| e.message);
                    ResearchOption {
                        cost: (&rule.cost).into(),
                        ticks: rule.ticks,
                        throughput: rule.throughput,
                        effect: kind.effect(n),
                        enabled: reason.is_none(),
                        reason,
                    }
                });
                ResearchTrack {
                    kind,
                    name: kind.name().into(),
                    level,
                    parents: kind.parents().to_vec(),
                    max_level: values.len() as u8,
                    effect: (level > 0).then(|| kind.effect(p.tech(Some(rules), kind))),
                    next,
                }
            })
            .collect();
        Some(Research {
            tracks,
            active: projects.first().cloned(),
            projects,
        })
    }
}
