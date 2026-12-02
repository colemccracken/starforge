use super::*;
use serde::{Deserialize, Serialize};

pub const RATE: u32 = 5;

#[derive(
    Clone,
    Copy,
    Debug,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Serialize,
    Deserialize,
    strum::IntoStaticStr,
    strum::EnumString,
)]
#[serde(rename_all = "snake_case")]
#[strum(serialize_all = "snake_case")]
pub enum Material {
    Common,
    Volatiles,
    Rare,
}

impl Material {
    pub(crate) const ALL: [Self; 3] = [Self::Common, Self::Volatiles, Self::Rare];
    pub fn units(self, stock: &crate::frame::Resources) -> u32 {
        match self {
            Self::Common => stock.common,
            Self::Volatiles => stock.volatiles,
            Self::Rare => stock.rare,
        }
    }
    pub fn stock(self, amount: u32) -> ResourceStockpiles {
        let mut stock = ResourceStockpiles::default();
        match self {
            Self::Common => stock.common_materials = amount,
            Self::Volatiles => stock.volatiles = amount,
            Self::Rare => stock.rare_materials = amount,
        };
        stock
    }
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExchangeOffer {
    pub give: Material,
    pub get: Material,
    pub rate: u32,
    pub max: u32,
    pub enabled: bool,
    pub reason: Option<String>,
}

pub(crate) fn site_priority(
    id: u32,
    connected: bool,
    local: Option<&crate::frame::Resources>,
) -> (bool, u64, Reverse<u32>) {
    let units = local.map_or(0, |s| {
        u64::from(s.common) + u64::from(s.volatiles) + u64::from(s.rare)
    });
    (connected, units, Reverse(id))
}

impl GameSession {
    fn exchange_site(&self, p: &crate::PlayerState) -> Option<&LocationState> {
        if !matches!(p.collapse, crate::CommandCollapseState::Collapsing { .. }) {
            return self
                .location_state(p.capital?)
                .ok()
                .filter(|l| l.controller == Some(p.player_id));
        }
        // All connected colonies share one pool. With no relay, trade at the
        // colony with the largest local stock, breaking ties by lowest body id.
        self.state
            .locations
            .iter()
            .filter(|l| l.controller == Some(p.player_id) && l.territory == TerritoryState::Owned)
            .max_by_key(|l| {
                let connected = l.economy.connected_to_empire;
                site_priority(
                    l.location_id,
                    connected,
                    (!connected).then(|| (&l.stockpiles).into()).as_ref(),
                )
            })
    }

    pub(crate) fn exchange_offers(&self, p: &crate::PlayerState) -> Option<Vec<ExchangeOffer>> {
        self.config.balance.skirmish.as_ref()?;
        let site = self.exchange_site(p);
        let gate = if self.skirmish_finished() {
            Some("The match has ended.")
        } else if self.config.balance.friction.is_none() {
            Some("The exchange is unavailable in this ruleset.")
        } else if p.collapse == crate::CommandCollapseState::Defeated {
            Some("This sovereign was defeated.")
        } else if site.is_none() {
            Some("Trade requires a world you control.")
        } else if p.collapse == crate::CommandCollapseState::Stable
            && site.is_some_and(|l| !l.economy.connected_to_empire)
        {
            Some("Reconnect the capital to trade.")
        } else if p.model_tier < 2 {
            Some("Reach Analytical to use the exchange.")
        } else {
            None
        };
        let stock = site
            .map_or(&p.economy.connected_stockpiles, |l| {
                self.available_stock(p.player_id, l)
            })
            .into();
        let mut offers = Vec::with_capacity(6);
        for give in Material::ALL {
            for get in Material::ALL.into_iter().filter(|&m| m != give) {
                let limit = (give.units(&stock) / RATE).min(u32::MAX - get.units(&stock));
                let reason = gate.or((limit == 0)
                    .then_some("The exchange needs five units to buy one and room to receive it."));
                offers.push(ExchangeOffer {
                    give,
                    get,
                    rate: RATE,
                    max: if reason.is_none() { limit } else { 0 },
                    enabled: reason.is_none(),
                    reason: reason.map(str::to_owned),
                });
            }
        }
        Some(offers)
    }
    pub(super) fn exchange(
        &mut self,
        id: PlayerId,
        give: Material,
        get: Material,
        amount: u32,
    ) -> Result<Vec<EventKind>, ValidationError> {
        let p = self.player_state(id)?;
        let invalid = |s: &str| ValidationError::new("invalid_exchange", s);
        let offers = self
            .exchange_offers(p)
            .ok_or_else(|| invalid("Trade requires a sovereign capital."))?;
        let offer = offers
            .iter()
            .find(|o| o.give == give && o.get == get)
            .ok_or_else(|| invalid("Choose two different materials."))?;
        if let Some(reason) = &offer.reason {
            return Err(invalid(reason));
        }
        if amount == 0 || amount > offer.max {
            return Err(invalid(
                "Choose a positive amount within the exchange limit.",
            ));
        }
        let site = self
            .exchange_site(p)
            .ok_or_else(|| invalid("Trade requires a world you control."))?;
        let body = site.location_id;
        let connected = site.economy.connected_to_empire;
        self.pay_project_cost(id, body, connected, &give.stock(RATE * amount), "exchange")?;
        let proceeds = if connected {
            &mut self.player_state_mut(id)?.treasury
        } else {
            &mut self.location_state_mut(body)?.stockpiles
        };
        proceeds.add_assign(&get.stock(amount));
        self.state.recompute_economy(&self.config.balance);
        Ok(vec![EventKind::War {
            strike: None,
            action: crate::war::WarEvent::ExchangeMade,
            body,
            other: None,
            text: format!(
                "Traded {} {} for {} {}.",
                RATE * amount,
                <&str>::from(give),
                amount,
                <&str>::from(get)
            ),
        }])
    }
}
