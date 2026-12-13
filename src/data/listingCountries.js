// ISO 3166-1 alpha-2 regions plus XK, the commonly used code for Kosovo.
const countryCodes = `
  AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ
  BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ
  CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ
  DE DJ DK DM DO DZ
  EC EE EG EH ER ES ET
  FI FJ FK FM FO FR
  GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY
  HK HM HN HR HT HU
  ID IE IL IM IN IO IQ IR IS IT
  JE JM JO JP
  KE KG KH KI KM KN KP KR KW KY KZ
  LA LB LC LI LK LR LS LT LU LV LY
  MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ
  NA NC NE NF NG NI NL NO NP NR NU NZ
  OM
  PA PE PF PG PH PK PL PM PN PR PS PT PW PY
  QA
  RE RO RS RU RW
  SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ
  TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ
  UA UG UM US UY UZ
  VA VC VE VG VI VN VU
  WF WS XK YE YT ZA ZM ZW
`.trim().split(/\s+/);

const englishNames = new Intl.DisplayNames("en", { type: "region" });
const nameOverrides = {
  BQ: "Caribbean Netherlands",
  MF: "Saint Martin",
  SX: "Sint Maarten",
  XK: "Kosovo",
};
const localDetails = {
  MF: "French part",
  SX: "Dutch part",
};
const aliases = {
  BQ: ["Bonaire", "Saba", "Sint Eustatius"],
  CD: ["Democratic Republic of the Congo", "DR Congo", "DRC"],
  CG: ["Republic of the Congo"],
  CI: ["Ivory Coast"],
  CV: ["Cape Verde"],
  CZ: ["Czech Republic"],
  GB: ["UK", "U.K.", "Great Britain", "Britain", "England", "Scotland", "Wales", "Northern Ireland"],
  MF: ["St. Martin", "Saint-Martin"],
  MK: ["Macedonia"],
  MM: ["Burma"],
  NL: ["Holland"],
  PS: ["Palestine"],
  SX: ["St. Maarten", "Saint Maarten"],
  SZ: ["Swaziland"],
  TR: ["Turkey"],
  US: ["USA", "U.S.A.", "U.S.", "United States of America"],
  VA: ["Holy See"],
};

export const listingCountryOptions = countryCodes
  .map((code) => {
    // Listing locations use commas to separate the locality from the country.
    const label = (nameOverrides[code] || englishNames.of(code)).replace(/,\s*/g, " ");
    return { value: label, label, description: localDetails[code], searchAliases: [code, ...(aliases[code] || [])] };
  })
  .sort((a, b) => a.label.localeCompare(b.label, "en"));
