//! Stable, reversible names for the full seed space. No map RNG draws.
//! Each base-million digit is one pronounceable word. Keep the order of
//! these tables stable: names are also shareable game addresses.
use crate::config::StarKind;
use serde::{Deserialize, Serialize};

#[rustfmt::skip]
const START: [&str; 100] = [
    "a", "e", "i", "o", "u", "ba", "be", "bi", "bo", "blu",
    "ca", "ce", "ci", "co", "cri", "da", "de", "di", "do", "dei",
    "fa", "fe", "fi", "fo", "fla", "ga", "ge", "gi", "go", "gla",
    "ha", "he", "hi", "ho", "hei", "ka", "ke", "ki", "ko", "ku",
    "la", "le", "li", "lo", "lu", "ma", "me", "mi", "mo", "mu",
    "na", "ne", "ni", "no", "nu", "pa", "pe", "pi", "po", "pu",
    "ra", "re", "ri", "ro", "ru", "sa", "se", "si", "so", "su",
    "ta", "te", "ti", "to", "tu", "va", "ve", "vi", "vo", "vu",
    "za", "ze", "zi", "zo", "zei", "ae", "ai", "au", "ei", "io",
    "bra", "bre", "bri", "dra", "dre", "tha", "the", "thi", "tho", "vae",
];

#[rustfmt::skip]
const MIDDLE: [&str; 100] = [
    "ba", "be", "bi", "bo", "bra", "ca", "ce", "ci", "co", "cro",
    "da", "de", "di", "do", "dei", "fa", "fe", "fi", "fo", "flo",
    "ga", "ge", "gi", "go", "gra", "ha", "he", "hi", "ho", "hei",
    "ka", "ke", "ki", "ko", "ku", "la", "le", "li", "lo", "lu",
    "ma", "me", "mi", "mo", "mu", "na", "ne", "ni", "no", "nu",
    "pa", "pe", "pi", "po", "pu", "ra", "re", "ri", "ro", "ru",
    "sa", "se", "si", "so", "su", "ta", "te", "ti", "to", "tra",
    "va", "ve", "vi", "vo", "vu", "za", "ze", "zi", "zo", "zei",
    "sha", "she", "sai", "sho", "shu", "tha", "the", "thi", "tho", "thu",
    "dra", "dre", "dri", "dro", "dru", "sta", "ste", "sti", "sto", "stu",
];

#[rustfmt::skip]
const END: [&str; 100] = [
    "ra", "ria", "ris", "rus", "ron", "rion", "rin", "rim", "rel", "ren",
    "la", "lia", "lis", "lus", "lon", "lian", "lyn", "lum", "len", "lor",
    "na", "nia", "nis", "nus", "non", "nion", "nar", "num", "nel", "nor",
    "ta", "tia", "tis", "tus", "ton", "tian", "tin", "thar", "tel", "tor",
    "sa", "sia", "sis", "sus", "son", "sion", "sar", "sol", "sel", "sor",
    "va", "via", "vis", "vus", "von", "vian", "vin", "vel", "ven", "vor",
    "da", "dia", "dis", "dus", "don", "dion", "dar", "den", "del", "dor",
    "ma", "mia", "mis", "mus", "mon", "mion", "mir", "mar", "mel", "mor",
    "tha", "thia", "this", "thus", "thon", "thion", "ther", "thra", "thel", "thor",
    "za", "zia", "zis", "zus", "zon", "zion", "zen", "zar", "zel", "zor",
];

const RADIX: u64 = 1_000_000;
// Permute the million words so adjacent seeds sound different. The multiplier
// and its inverse have product 1 modulo RADIX. The offset anchors Vaelora.
const STEP: u64 = 618_033;
const INVERSE: u64 = 7_697;
const OFFSET: u64 = 823_671;

#[derive(Serialize)]
pub struct SystemIdentity {
    /// Preserve all 64 bits in browsers.
    pub seed: String,
    pub name: String,
    pub spectral_class: String,
}

/// One SplitMix64 step, also used by the content generator. Derive the
/// stellar type from the first word without advancing the map's stream.
pub fn next_word(state: &mut u64) -> u64 {
    *state = state.wrapping_add(0x9e3779b97f4a7c15);
    let mut z = *state;
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d049bb133111eb);
    z ^ (z >> 31)
}

/// Use the same first word for the map's habitable zone and the visible star.
pub fn star_kind(word: u64) -> StarKind {
    match word % 4 {
        0 => StarKind::RedDwarf,
        1 => StarKind::YellowWhite,
        2 => StarKind::OrangeDwarf,
        _ => StarKind::YellowDwarf,
    }
}

impl SystemIdentity {
    pub fn new(seed: u64) -> Self {
        let mut state = seed;
        let word = next_word(&mut state);
        let class = match star_kind(word) {
            StarKind::RedDwarf => 'M',
            StarKind::OrangeDwarf => 'K',
            StarKind::YellowDwarf => 'G',
            StarKind::YellowWhite => 'F',
        };
        let subclass = word / 4 % 10;
        Self {
            seed: seed.to_string(),
            name: system_name(seed),
            spectral_class: format!("{class}{subclass}"),
        }
    }
}

pub fn system_name(seed: u64) -> String {
    fn append(seed: u64, out: &mut String) {
        if seed >= RADIX {
            append(seed / RADIX, out);
            out.push('-');
        }
        let value = (((seed % RADIX) * STEP + OFFSET) % RADIX) as usize;
        let first = START[value / 10_000];
        out.push(first.as_bytes()[0].to_ascii_uppercase() as char);
        out.push_str(&first[1..]);
        out.push_str(MIDDLE[value / 100 % 100]);
        out.push_str(END[value % 100]);
    }
    let mut name = String::with_capacity(12);
    append(seed, &mut name);
    name
}

// START and MIDDLE end in a vowel group. The next part always begins
// with a consonant, so even "va" and "vae" have an unambiguous boundary.
fn part<'a>(input: &mut &'a str) -> Option<&'a str> {
    let vowel = |c: char| "aeiou".contains(c);
    let start = input.find(vowel)?;
    let end = start + input[start..].find(|c| !vowel(c))?;
    let (part, rest) = input.split_at(end);
    *input = rest;
    Some(part)
}

fn decode(word: &str) -> Option<u64> {
    let mut rest = word;
    let first = part(&mut rest)?;
    let middle = part(&mut rest)?;
    let a = START.iter().position(|&s| s == first)?;
    let b = MIDDLE.iter().position(|&s| s == middle)?;
    let c = END.iter().position(|&s| s == rest)?;
    let index = (a * 10_000 + b * 100 + c) as u64;
    Some((index + RADIX - OFFSET) * INVERSE % RADIX)
}

fn parse(input: &str) -> Option<u64> {
    let input = input.trim();
    if input.is_empty() || input.len() > 64 {
        return None;
    }
    if input.as_bytes()[0].is_ascii_digit() {
        // Accept plain digits and the triplet grouping used on screen.
        let mut groups = input.split(|c: char| c.is_whitespace() || c == ',');
        let first = groups.next()?;
        let mut value = first.parse::<u64>().ok()?;
        for group in groups {
            if first.len() > 3 || group.len() != 3 || !group.bytes().all(|b| b.is_ascii_digit()) {
                return None;
            }
            value = value.checked_mul(1_000)?.checked_add(group.parse().ok()?)?;
        }
        return Some(value);
    }
    let lower = input.to_ascii_lowercase();
    let mut words = lower.split('-');
    let mut seed = decode(words.next()?)?;
    for word in words {
        if seed == 0 {
            return None; // no leading zero words
        }
        seed = seed.checked_mul(RADIX)?.checked_add(decode(word)?)?;
    }
    Some(seed)
}

pub fn parse_seed(input: &str) -> Result<u64, &'static str> {
    parse(input).ok_or("Enter a valid system name or a whole seed number.")
}

pub fn deserialize_seed<'de, D: serde::Deserializer<'de>>(
    deserializer: D,
) -> Result<u64, D::Error> {
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum Input {
        Seed(u64),
        Text(String),
    }
    match Input::deserialize(deserializer)? {
        Input::Seed(seed) => Ok(seed),
        Input::Text(text) => parse_seed(&text).map_err(serde::de::Error::custom),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_one_word_names_round_trip() {
        // An inverse for every seed also proves that no two names collide.
        for seed in 0..RADIX {
            let name = system_name(seed);
            assert!(!name.contains('-'));
            assert_eq!(parse_seed(&name), Ok(seed), "{name}");
        }
    }

    #[test]
    fn all_stellar_classes_occur() {
        let classes: std::collections::BTreeSet<_> = (0..1_000)
            .map(|seed| SystemIdentity::new(seed).spectral_class)
            .collect();
        assert_eq!(classes.len(), 40);
        assert_eq!(SystemIdentity::new(42).spectral_class, "F3");
    }

    #[test]
    fn names_and_numeric_addresses_are_stable() {
        assert_eq!(system_name(482_913), "Vaelora");
        assert_eq!(system_name(42), "Vodavel");
        for text in ["482913", "482 913", "482,913", "  vAeLoRa "] {
            assert_eq!(parse_seed(text), Ok(482_913));
        }
        for seed in [
            0,
            RADIX,
            RADIX + 1,
            RADIX.pow(2),
            1 << 53,
            (1 << 53) + 1,
            u64::MAX,
        ] {
            assert_eq!(parse_seed(&system_name(seed)), Ok(seed));
            assert_eq!(parse_seed(&seed.to_string()), Ok(seed));
        }
        for bad in [
            "",
            "-1",
            "12a34",
            "12.34",
            "1 23",
            "1e3",
            "Zilemia-Vaelora",
            "Vaelora-",
            "Vaelora-Vaelora-Vaelora-Vaelora",
            "18446744073709551616",
        ] {
            assert!(parse_seed(bad).is_err(), "{bad}");
        }
    }
}
