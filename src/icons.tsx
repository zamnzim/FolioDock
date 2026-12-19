import BTC from '@web3icons/core/svgs/tokens/background/BTC.svg.js'
import ETH from '@web3icons/core/svgs/tokens/background/ETH.svg.js'
import SOL from '@web3icons/core/svgs/tokens/branded/SOL.svg.js'
import USDC from '@web3icons/core/svgs/tokens/background/USDC.svg.js'
import USDT from '@web3icons/core/svgs/tokens/background/USDT.svg.js'
import LINK from '@web3icons/core/svgs/tokens/background/LINK.svg.js'
import AVAX from '@web3icons/core/svgs/tokens/background/AVAX.svg.js'
import JUP from '@web3icons/core/svgs/tokens/background/JUP.svg.js'
import ARB from '@web3icons/core/svgs/tokens/background/ARB.svg.js'
import UNI from '@web3icons/core/svgs/tokens/background/UNI.svg.js'
import AAVE from '@web3icons/core/svgs/tokens/background/AAVE.svg.js'
import RAY from '@web3icons/core/svgs/tokens/background/RAY.svg.js'
import LDO from '@web3icons/core/svgs/tokens/background/LDO.svg.js'
import SUI from '@web3icons/core/svgs/tokens/background/SUI.svg.js'
import DOT from '@web3icons/core/svgs/tokens/background/DOT.svg.js'
import POL from '@web3icons/core/svgs/tokens/background/POL.svg.js'
import BNB from '@web3icons/core/svgs/tokens/background/BNB.svg.js'
import DOGE from '@web3icons/core/svgs/tokens/background/DOGE.svg.js'
import ADA from '@web3icons/core/svgs/tokens/background/ADA.svg.js'
import XRP from '@web3icons/core/svgs/tokens/background/XRP.svg.js'
import XLM from '@web3icons/core/svgs/tokens/background/XLM.svg.js'
import LTC from '@web3icons/core/svgs/tokens/background/LTC.svg.js'
import BCH from '@web3icons/core/svgs/tokens/background/BCH.svg.js'
import OP from '@web3icons/core/svgs/tokens/background/OP.svg.js'
import ATOM from '@web3icons/core/svgs/tokens/background/ATOM.svg.js'
import DAI from '@web3icons/core/svgs/tokens/background/DAI.svg.js'
import NEAR from '@web3icons/core/svgs/tokens/background/NEAR.svg.js'
import WBTC from '@web3icons/core/svgs/tokens/background/WBTC.svg.js'
import TRX from '@web3icons/core/svgs/tokens/background/TRX.svg.js'
import PYTH from '@web3icons/core/svgs/tokens/background/PYTH.svg.js'
import PEPE from '@web3icons/core/svgs/tokens/background/PEPE.svg.js'
import FIL from '@web3icons/core/svgs/tokens/background/FIL.svg.js'
import SHIB from '@web3icons/core/svgs/tokens/background/SHIB.svg.js'
import FTM from '@web3icons/core/svgs/tokens/background/FTM.svg.js'
import MKR from '@web3icons/core/svgs/tokens/background/MKR.svg.js'
import SNX from '@web3icons/core/svgs/tokens/background/SNX.svg.js'
import XMR from '@web3icons/core/svgs/tokens/background/XMR.svg.js'
import Coinbase from '@web3icons/core/svgs/exchanges/background/coinbase.svg.js'
import Kraken from '@web3icons/core/svgs/exchanges/background/kraken.svg.js'
const logos: Record<string, string> = {
  BTC,
  ETH,
  SOL,
  USDC,
  USDT,
  LINK,
  AVAX,
  JUP,
  ARB,
  UNI,
  AAVE,
  RAY,
  LDO,
  SUI,
  DOT,
  POL,
  BNB,
  DOGE,
  ADA,
  XRP,
  XLM,
  LTC,
  BCH,
  OP,
  ATOM,
  DAI,
  NEAR,
  WBTC,
  TRX,
  PYTH,
  PEPE,
  FIL,
  SHIB,
  FTM,
  MKR,
  SNX,
  XMR,
  Coinbase,
  Kraken,
  Uniswap: UNI,
  Lido: LDO,
  Jupiter: JUP,
  Aave: AAVE,
  Raydium: RAY,
  Solana: SOL,
  Ethereum: ETH,
  Bitcoin: BTC,
  WETH: ETH,
  stETH: ETH,
}
export function Logo({ id, size = 36 }: { id: string; size?: number }) {
  const svg = Object.hasOwn(logos, id) && logos[id]
  const style = { width: size, height: size }
  if (!svg)
    return (
      <span className="logo letter" style={{ ...style, fontSize: size * 0.34 }}>
        {id.slice(0, 2).toUpperCase()}
      </span>
    )
  return <img className="logo" style={style} alt="" src={'data:image/svg+xml,' + encodeURIComponent(svg)} />
}
