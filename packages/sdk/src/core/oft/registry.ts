/**
 * The stablecoins that move over LayerZero (issuer-run OFT contracts), where each one lives.
 *
 * Every address was read from mainnet on 21 Dec 2026: the Stellar contract's `peer(eid)` names the
 * EVM contract, and that contract's `peers(30600)` names the Stellar one back. A chain whose
 * contract does not point back is left out (USDT0 on Unichain, on that day). Mantle, Berachain,
 * Flare, Rootstock, MegaETH, Conflux, Stable and Tempo are USDT0 chains that the app has no other
 * route to; Tempo's token is a protocol-level contract and was only read, never sent from. `pnpm --filter @xebra/sdk oft:verify`
 * repeats the check.
 */

/** LayerZero endpoint ids, its own numbering of chains. */
export const LZ_EIDS = {
  stellar: 30600,
  ethereum: 30101,
  arbitrum: 30110,
  optimism: 30111,
  polygon: 30109,
  sei: 30280,
  hyperevm: 30367,
  ink: 30339,
  monad: 30390,
  plasma: 30383,
  xlayer: 30274,
  morph: 30322,
  mantle: 30181,
  berachain: 30362,
  flare: 30295,
  rootstock: 30333,
  megaeth: 30398,
  conflux: 30212,
  stable: 30396,
  tempo: 30410,
} as const;

export type OftChain = keyof typeof LZ_EIDS;
export type OftCoin = "USDT0" | "PYUSD" | "USDe";

export interface OftDeployment {
  /** The contract `send` is called on. */
  oft: string;
  /** The token it moves; on Stellar, the asset's contract. */
  token: string;
  /** The token's own decimals on this chain. */
  decimals: number;
  /** The contract pulls the token, so the sender approves it first. */
  approvalRequired: boolean;
}

/** Decimals every OFT here carries across chains: anything finer stays behind. */
export const OFT_SHARED_DECIMALS = 6;

export const OFT_DEPLOYMENTS: Record<OftCoin, Partial<Record<OftChain, OftDeployment>>> = {
  USDT0: {
    stellar: {
      oft: "CBOWOLFSDM5PZXNFIVDMP5NZ7U2GSIHED6H6R446QOHF266XINKUMMF6",
      token: "CBSJZEIO5C7KC2SF3MKSNXXJSW5G3VTNBX4ATMKUI3B2MR4JKM4R26YF",
      decimals: 7,
      approvalRequired: false,
    },
    ethereum: {
      oft: "0x6C96dE32CEa08842dcc4058c14d3aaAD7Fa41dee",
      token: "0xdAC17F958D2ee523a2206206994597C13D831ec7",
      decimals: 6,
      approvalRequired: true,
    },
    arbitrum: {
      oft: "0x14E4A1B13bf7F943c8ff7C51fb60FA964A298D92",
      token: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9",
      decimals: 6,
      approvalRequired: false,
    },
    optimism: {
      oft: "0xF03b4d9AC1D5d1E7c4cEf54C2A313b9fe051A0aD",
      token: "0x01bFF41798a0BcF287b996046Ca68b395DbC1071",
      decimals: 6,
      approvalRequired: false,
    },
    polygon: {
      oft: "0x6BA10300f0DC58B7a1e4c0e41f5daBb7D7829e13",
      token: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F",
      decimals: 6,
      approvalRequired: false,
    },
    sei: {
      oft: "0x56Fe74A2e3b484b921c447357203431a3485CC60",
      token: "0x9151434b16b9763660705744891fA906F660EcC5",
      decimals: 6,
      approvalRequired: false,
    },
    hyperevm: {
      oft: "0x904861a24F30EC96ea7CFC3bE9EA4B476d237e98",
      token: "0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb",
      decimals: 6,
      approvalRequired: false,
    },
    ink: {
      oft: "0x1cB6De532588fCA4a21B7209DE7C456AF8434A65",
      token: "0x0200C29006150606B650577BBE7B6248F58470c1",
      decimals: 6,
      approvalRequired: false,
    },
    monad: {
      oft: "0x9151434b16b9763660705744891fA906F660EcC5",
      token: "0xe7cd86e13AC4309349F30B3435a9d337750fC82D",
      decimals: 6,
      approvalRequired: false,
    },
    plasma: {
      oft: "0x02ca37966753bDdDf11216B73B16C1dE756A7CF9",
      token: "0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb",
      decimals: 6,
      approvalRequired: false,
    },
    xlayer: {
      oft: "0x94BCCa6bdfd6A61817Ab0E960bFedE4984505554",
      token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736",
      decimals: 6,
      approvalRequired: false,
    },
    morph: {
      oft: "0xcb768e263FB1C62214E7cab4AA8d036D76dc59CC",
      token: "0xe7cd86e13AC4309349F30B3435a9d337750fC82D",
      decimals: 6,
      approvalRequired: false,
    },
    mantle: {
      oft: "0xcb768e263FB1C62214E7cab4AA8d036D76dc59CC",
      token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736",
      decimals: 6,
      approvalRequired: false,
    },
    berachain: {
      oft: "0x3Dc96399109df5ceb2C226664A086140bD0379cB",
      token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736",
      decimals: 6,
      approvalRequired: false,
    },
    flare: {
      oft: "0x567287d2A9829215a37e3B88843d32f9221E7588",
      token: "0xe7cd86e13AC4309349F30B3435a9d337750fC82D",
      decimals: 6,
      approvalRequired: false,
    },
    rootstock: {
      oft: "0x1a594d5d5d1c426281C1064B07f23F57B2716B61",
      token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736",
      decimals: 6,
      approvalRequired: false,
    },
    megaeth: {
      oft: "0x9151434b16b9763660705744891fA906F660EcC5",
      token: "0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb",
      decimals: 6,
      approvalRequired: false,
    },
    conflux: {
      oft: "0xC57efa1c7113D98BdA6F9f249471704Ece5dd84A",
      token: "0xaf37E8B6C9ED7f6318979f56Fc287d76c30847ff",
      decimals: 6,
      approvalRequired: false,
    },
    stable: {
      oft: "0xedaba024be4d87974d5aB11C6Dd586963CcCB027",
      token: "0x779Ded0c9e1022225f8E0630b35a9b54bE713736",
      decimals: 6,
      approvalRequired: false,
    },
    tempo: {
      oft: "0xaf37E8B6C9ED7f6318979f56Fc287d76c30847ff",
      token: "0x20C00000000000000000000014f22CA97301EB73",
      decimals: 6,
      approvalRequired: true,
    },
  },
  PYUSD: {
    stellar: {
      oft: "CBLELM7O6T2F6VESY5MLVUKQQV4Y3AXEWO626ZAR6QUBYTEO22RHEGHJ",
      token: "CCCRWH6Q3FNP3I2I57BDLM5AFAT7O6OF6GKQOC6SSJNDAVRZ57SPHGU2",
      decimals: 7,
      approvalRequired: false,
    },
    ethereum: {
      oft: "0xa2C323fE5A74aDffAd2bf3E007E36bb029606444",
      token: "0x6c3ea9036406852006290770BEdFcAbA0e23A0e8",
      decimals: 6,
      approvalRequired: false,
    },
  },
  USDe: {
    stellar: {
      oft: "CALAHXN6JVGMLWYRZACKZIM6ZZCOZDYSL2RK6Z62NUSOP4ICYWAICM5D",
      token: "CCNOV6XVI2O5BSTA3232GIRUQULDEBV7IWGKM6QKI6II5OIIQTU24JJN",
      decimals: 7,
      approvalRequired: false,
    },
    ethereum: {
      oft: "0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34",
      token: "0x4c9EDD5852cd905f086C759E8383e09bff1E68B3",
      decimals: 18,
      approvalRequired: true,
    },
  },
};
