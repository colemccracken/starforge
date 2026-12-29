//! Waiting orders reserve nothing. Only the player's queue edits enter the replay
//! log. The simulation reproduces automatic starts on the same tick as live play.
use super::*;
use crate::frame::QueuedOrder;

impl QueuedOrder {
    pub(crate) fn is_upgrade(&self, body: u32, infra: &InfrastructureKind) -> bool {
        matches!(self, Self::Upgrade { body: b, infra: k, .. } if *b == body && k == infra)
    }

    pub(crate) fn is_research(&self, id: &str) -> bool {
        matches!(self, Self::Research { technology, .. } if technology == id)
    }

    pub(crate) fn can_wait(error: &ValidationError) -> bool {
        matches!(
            error.code.as_str(),
            "insufficient_materials" | "insufficient_throughput"
        )
    }
}

impl GameSession {
    pub(super) fn queue_order(
        &mut self,
        id: PlayerId,
        order: QueuedOrder,
    ) -> Result<Vec<EventKind>, ValidationError> {
        if self.player_state(id)?.queue.contains(&order) {
            return Err(ValidationError::new(
                "already_queued",
                "That order is already waiting.",
            ));
        }
        // A live host may already have the resources by the time the order arrives.
        match self.try_order(id, &order) {
            Err(error) if QueuedOrder::can_wait(&error) => {
                self.player_state_mut(id)?.queue.push(order);
                Ok(Vec::new())
            }
            result => result,
        }
    }

    pub(super) fn cancel_queued(
        &mut self,
        id: PlayerId,
        order: QueuedOrder,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let queue = &mut self.player_state_mut(id)?.queue;
        let index = queue
            .iter()
            .position(|item| item == &order)
            .ok_or_else(|| {
                ValidationError::new("not_queued", "That order is no longer waiting.")
            })?;
        queue.remove(index);
        Ok(Vec::new())
    }

    pub(super) fn remove_queued_upgrade(
        &mut self,
        id: PlayerId,
        body: u32,
        infra: &InfrastructureKind,
    ) {
        if let Ok(player) = self.player_state_mut(id) {
            player.queue.retain(|order| !order.is_upgrade(body, infra));
        }
    }

    fn try_order(
        &mut self,
        id: PlayerId,
        order: &QueuedOrder,
    ) -> Result<Vec<EventKind>, ValidationError> {
        match order {
            QueuedOrder::Upgrade { body, infra, level } => {
                let location = self.controlled_location_state(id, *body)?;
                let current = infrastructure_family_level(&location.infrastructure, infra.clone());
                if infra.next_level(current) != *level {
                    return Err(ValidationError::new(
                        "stale_upgrade",
                        "Choose the next level of this installation.",
                    ));
                }
                self.apply_queue_infrastructure_development(id, *body, infra.clone())
            }
            QueuedOrder::Research { track, technology } => {
                let level = self
                    .research_offer(self.player_state(id)?, *track, Some(technology))?
                    .level;
                self.apply_start_research_project(
                    id,
                    ResearchBranch::Technology(*track),
                    level,
                    Some(technology),
                )
            }
        }
    }

    pub(super) fn start_waiting_orders(&mut self) {
        for index in 0..self.state.players.len() {
            let player = &mut self.state.players[index];
            if player.queue.is_empty() {
                continue;
            }
            if player.defeated || self.state.victory != crate::VictoryState::Ongoing {
                player.queue.clear();
                continue;
            }
            let id = player.player_id;
            // Recheck after every purchase. A cheaper order, or one using a
            // disconnected world's own stores, may fit even if an older one waits.
            let mut waiting = std::mem::take(&mut player.queue);
            waiting.retain(|order| {
                match self.try_order(id, order) {
                    Ok(events) => {
                        self.event_log
                            .extend(events.into_iter().map(|kind| EventRecord {
                                tick_id: self.state.tick_id,
                                player_id: Some(id),
                                kind,
                            }));
                        self.update_training_priority();
                        false
                    }
                    Err(error) => {
                        // A lost site, changed level or obsolete project can never
                        // be substituted. Temporary outages and repairs can clear.
                        !matches!(
                            error.code.as_str(),
                            "location_not_controlled"
                                | "unknown_location"
                                | "stale_upgrade"
                                | "invalid_technology"
                                | "research_active"
                        )
                    }
                }
            });
            self.state.players[index].queue = waiting;
        }
    }
}
