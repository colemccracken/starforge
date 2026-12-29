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
    pub name: String,
    pub technology: String,
    pub target_level: u8,
    pub progress_ticks: u32,
    pub required_ticks: u32,
    pub throughput: u32,
    pub paused: bool,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResearchTrack {
    pub kind: Track,
    pub min_level: u8,
    pub name: String,
    pub level: u8,
    pub max_level: u8,
    pub choice_levels: Vec<u8>,
    pub completed: Vec<String>,
    pub effect: Option<String>,
    pub next: Option<ResearchOption>,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResearchChoice {
    pub id: String,
    pub name: String,
    pub effect: String,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ResearchOption {
    pub id: String,
    pub name: String,
    pub alternative: Option<ResearchChoice>,
    pub level: u8,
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
                1 => vec!["Level 1 industry, local defenses and Economy research.".into()],
                2 => vec![
                    "All research tracks and agents unlock.".into(),
                    "Level 2 upgrades and orbital installations unlock, including shipyards."
                        .into(),
                ],
                3 => vec![
                    format!("Power and capacity increase by {}%.", m.efficiency(tier)),
                    "Stronger agents, level 3 upgrades and research.".into(),
                ],
                4 => vec![
                    format!(
                        "Power and capacity increase by {}%. Agents operate at full strength.",
                        m.efficiency(tier)
                    ),
                    format!(
                        "One level 4 specialization. The ascension complex requires a level {} datacenter.",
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
            .keys()
            .map(|&kind| {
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
                    throughput: p.agent_cost(rules, kind),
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
                let track = r.branch.track()?;
                Some(ResearchProject {
                    track,
                    name: r.technology_name(Some(rules))?.into(),
                    technology: track.technology_id(r.target_level, r.alternative),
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
                let target = kind.next_level(level);
                let next = self.research_rule(kind, target).ok().map(|(rule, n)| {
                    let reason = self.research_blocker(p, kind, target).map(|e| e.message);
                    ResearchOption {
                        id: kind.technology_id(target, false),
                        alternative: n.alternative.as_ref().map(|choice| ResearchChoice {
                            id: kind.technology_id(target, true),
                            name: choice.name.clone(),
                            effect: choice.description(target),
                        }),
                        cost: (&rule.cost).into(),
                        ticks: rule.ticks,
                        throughput: rule.throughput,
                        name: n.name.clone(),
                        level: target,
                        effect: n.gain_description(values.get(&(target - 1)), target),
                        enabled: reason.is_none(),
                        reason,
                    }
                });
                ResearchTrack {
                    kind,
                    name: kind.name().into(),
                    level,
                    min_level: kind.min_level(),
                    max_level: values.keys().copied().max().unwrap_or(0),
                    choice_levels: values
                        .iter()
                        .filter_map(|(&n, tech)| tech.alternative.as_ref().map(|_| n))
                        .collect(),
                    completed: (kind.min_level()..=level)
                        .map(|n| kind.technology_id(n, p.research.chose_alternative(kind, n)))
                        .collect(),
                    effect: p.research.track_effect(kind, level, values),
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
