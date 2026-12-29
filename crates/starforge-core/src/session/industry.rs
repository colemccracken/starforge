use super::*;
use crate::{PlayerState, frame::RecycleOption, mind::Bonus, session::exchange::Material};

impl LocationState {
    pub(crate) fn recycling(&self, family: &InfrastructureKind) -> bool {
        self.infrastructure_projects.iter().any(|p| matches!(&p.kind,
            InfrastructureProjectKind::Recycle { infrastructure_kind, .. } if infrastructure_kind == family))
    }

    pub(crate) fn invested(
        &self,
        balance: &crate::BalanceConfig,
        family: &InfrastructureKind,
    ) -> ResourceStockpiles {
        self.installed_cost.get(family).cloned().unwrap_or_else(|| {
            let mut total = ResourceStockpiles::default();
            // Pre-built levels (including a colony package) have their ordinary build value.
            for level in family.min_level()
                ..=infrastructure_family_level(&self.infrastructure, family.clone())
            {
                total.add_assign(
                    &balance
                        .construction(
                            family,
                            self.build_capacity.clone(),
                            self.has_environmental_hazard,
                            0,
                            level,
                        )
                        .cost,
                );
            }
            total
        })
    }
}

impl GameSession {
    pub(crate) fn mining_blocker(
        &self,
        l: &LocationState,
        material: Material,
    ) -> Option<&'static str> {
        if self.skirmish_finished() {
            Some("The match has ended.")
        } else if !l
            .infrastructure
            .iter()
            .any(|i| i.kind == InfrastructureKind::MiningSite)
        {
            Some("Build a mining site here first.")
        } else if l.mining_material() == material {
            Some("The mine already works this material.")
        } else {
            None
        }
    }

    pub(crate) fn retool_ticks(&self, p: &PlayerState) -> u32 {
        let balance = &self.config.balance;
        if p.tech(balance.mind.as_ref(), Bonus::RapidRetooling) > 0 {
            0
        } else {
            balance.retool_ticks
        }
    }

    pub(super) fn set_mining(
        &mut self,
        id: PlayerId,
        body: u32,
        material: Material,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let l = self.controlled_location_state(id, body)?;
        if let Some(reason) = self.mining_blocker(l, material) {
            return Err(ValidationError::new("mining_unavailable", reason));
        }
        let ticks = self.retool_ticks(self.player_state(id)?);
        let l = self.location_state_mut(body)?;
        l.mining_focus = Some(material);
        l.retooling_ticks = ticks;
        self.state.recompute_economy(&self.config.balance);
        Ok(vec![EventKind::MiningChanged {
            location_id: body,
            material,
        }])
    }

    pub(crate) fn recycle_option(
        &self,
        p: &PlayerState,
        l: &LocationState,
        kind: &InfrastructureKind,
    ) -> Option<RecycleOption> {
        use InfrastructureKind::*;
        if !l.infrastructure.iter().any(|i| &i.kind == kind) {
            return None;
        }
        let reason = if self.skirmish_finished() {
            Some("The match has ended.")
        } else if l.territory == TerritoryState::Contested
            || !l.contesting_players.is_empty()
            || l.military.siege.is_some()
            || l.military.battle.is_some()
        {
            Some("Secure this world before recycling an installation.")
        } else if *kind == AscensionComplex
            && p.training
                .as_ref()
                .and_then(|run| run.ascension_site_location_id)
                == Some(l.location_id)
        {
            Some("This complex is hosting the ascension sequence.")
        } else if has_queued_infrastructure_family_project(&l.infrastructure_projects, kind.clone())
            || l.military.queue.iter().any(|u| u.factory() == *kind)
            || (*kind == StrategicArsenal && l.friction.warhead_work.is_some())
        {
            Some("Finish the work on this installation first.")
        } else if l
            .friction
            .incident
            .as_ref()
            .is_some_and(|i| i.family == *kind)
        {
            Some("Resolve the incident here first.")
        } else {
            None
        };
        let balance = &self.config.balance;
        let closed_loop = p.tech(balance.mind.as_ref(), Bonus::ClosedLoop);
        let refund = crate::balance::scale_cost_by_percent(
            l.invested(balance, kind),
            balance.recycle_refund_percent.max(closed_loop).min(100),
        );
        Some(RecycleOption {
            refund: (&refund).into(),
            ticks: if closed_loop > 0 {
                1
            } else {
                balance.recycle_ticks.max(1)
            },
            enabled: reason.is_none(),
            reason: reason.map(str::to_owned),
        })
    }

    pub(super) fn recycle(
        &mut self,
        id: PlayerId,
        body: u32,
        infra: InfrastructureKind,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let l = self.controlled_location_state(id, body)?;
        let option = self
            .recycle_option(self.player_state(id)?, l, &infra)
            .ok_or_else(|| {
                ValidationError::new(
                    "recycle_unavailable",
                    "This installation cannot be recycled.",
                )
            })?;
        if let Some(reason) = option.reason {
            return Err(ValidationError::new("recycle_unavailable", reason));
        }
        let refund = ResourceStockpiles {
            common_materials: option.refund.common,
            volatiles: option.refund.volatiles,
            rare_materials: option.refund.rare,
        };
        self.location_state_mut(body)?
            .infrastructure_projects
            .push(InfrastructureProjectState {
                kind: InfrastructureProjectKind::Recycle {
                    infrastructure_kind: infra.clone(),
                    refund,
                },
                remaining_ticks: option.ticks,
                total_ticks: option.ticks,
                started_at: None,
            });
        self.remove_queued_upgrade(id, body, &infra);
        Ok(vec![EventKind::RecycleStarted {
            location_id: body,
            kind: infra,
        }])
    }
}
