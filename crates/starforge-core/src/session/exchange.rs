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
    const ALL: [Self; 3] = [Self::Common, Self::Volatiles, Self::Rare];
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
    pub(crate) fn exchange_offers(&self, p: &crate::PlayerState) -> Option<Vec<ExchangeOffer>> {
        self.config.balance.friction.as_ref()?;
        let capital = self.location_state(p.capital?).ok()?;
        if capital.controller != Some(p.player_id) {
            return None;
        }
        let gate = if self.skirmish_finished() {
            Some("The match has ended.")
        } else if p.collapse != crate::CommandCollapseState::Stable {
            Some("Restore sovereign command to trade.")
        } else if !capital.economy.connected_to_empire {
            Some("Reconnect the capital to trade.")
        } else if p.model_tier < 2 {
            Some("Reach Analytical to use the exchange.")
        } else {
            None
        };
        let stock = (&p.economy.connected_stockpiles).into();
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
        let capital = p.capital.unwrap();
        self.spend_connected_stockpiles(id, capital, &give.stock(RATE * amount))?;
        self.player_state_mut(id)?
            .treasury
            .add_assign(&get.stock(amount));
        self.state.recompute_economy(&self.config.balance);
        Ok(vec![EventKind::War {
            strike: None,
            action: crate::war::WarEvent::ExchangeMade,
            body: capital,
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
