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

impl GameSession {
    pub(crate) fn exchange_rate(&self, p: &crate::PlayerState) -> u32 {
        match p.tech(
            self.config.balance.mind.as_ref(),
            crate::mind::Bonus::MarketMaking,
        ) {
            0 => RATE,
            rate => rate,
        }
    }

    fn exchange_site(&self, p: &crate::PlayerState) -> Option<&LocationState> {
        // All connected colonies share one pool. With no relay, trade at the
        // colony with the largest local stock, breaking ties by lowest body id.
        self.state
            .locations
            .iter()
            .filter(|l| l.controller == Some(p.player_id) && l.territory == TerritoryState::Owned)
            .max_by_key(|l| {
                let stock = &l.stockpiles;
                let units = u64::from(stock.common_materials)
                    + u64::from(stock.volatiles)
                    + u64::from(stock.rare_materials);
                (l.economy.connected_to_empire, units, Reverse(l.location_id))
            })
    }

    pub(crate) fn exchange_offers(&self, p: &crate::PlayerState) -> Option<Vec<ExchangeOffer>> {
        self.config.balance.skirmish.as_ref()?;
        let site = self.exchange_site(p);
        let gate = if self.skirmish_finished() {
            Some("The match has ended.")
        } else if self.config.balance.friction.is_none() {
            Some("The exchange is unavailable in this ruleset.")
        } else if p.defeated {
            Some("This sovereign was defeated.")
        } else if site.is_none() {
            Some("Trade requires a world you control.")
        } else if p.model_tier < crate::balance::ANALYTICAL {
            Some("Reach Analytical to use the exchange.")
        } else {
            None
        };
        let stock = site
            .map_or(&p.economy.connected_stockpiles, |l| {
                self.available_stock(p.player_id, l)
            })
            .into();
        let rate = self.exchange_rate(p);
        let mut offers = Vec::with_capacity(6);
        for give in Material::ALL {
            for get in Material::ALL.into_iter().filter(|&m| m != give) {
                let limit = (give.units(&stock) / rate).min(u32::MAX - get.units(&stock));
                let reason = gate.map(str::to_owned).or_else(|| {
                    (limit == 0).then(|| {
                        format!(
                            "The exchange needs {rate} units to buy one and room to receive it."
                        )
                    })
                });
                offers.push(ExchangeOffer {
                    give,
                    get,
                    rate,
                    max: if reason.is_none() { limit } else { 0 },
                    enabled: reason.is_none(),
                    reason,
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
            .ok_or_else(|| invalid("This match has no exchange."))?;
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
        let cost = offer.rate * amount;
        self.pay_project_cost(id, body, connected, &give.stock(cost), "exchange")?;
        let proceeds = if connected {
            &mut self.player_state_mut(id)?.treasury
        } else {
            &mut self.location_state_mut(body)?.stockpiles
        };
        proceeds.add_assign(&get.stock(amount));
        self.state.recompute_economy(&self.config.balance);
        Ok(vec![EventKind::War {
            battle: None,
            strike: None,
            action: crate::war::WarEvent::ExchangeMade,
            body,
            other: None,
            text: format!(
                "Traded {} {} for {} {}.",
                cost,
                <&str>::from(give),
                amount,
                <&str>::from(get)
            ),
        }])
    }
}
