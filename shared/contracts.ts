type Token = [contract: string, symbol: string, decimals: number]
export const contracts: Record<number, Token[]> = {
  1: [
    ['0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 'USDC', 6],
    ['0xdac17f958d2ee523a2206206994597c13d831ec7', 'USDT', 6],
    ['0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', 'WETH', 18],
    ['0x6b175474e89094c44da98b954eedeac495271d0f', 'DAI', 18],
    ['0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', 'WBTC', 8],
  ],
  8453: [
    ['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', 'USDC', 6],
    ['0x4200000000000000000000000000000000000006', 'WETH', 18],
    ['0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', 'cbBTC', 8],
    ['0x50c5725949a6f0c72e6c4a641f24049a917db0cb', 'DAI', 18],
    ['0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca', 'USDbC', 6],
    ['0xfde4c96c8593536e31f229ea8f37b2ada2699bb2', 'USDT', 6],
    ['0xacfe6019ed1a7dc6f7b508c02d1b04ec88cc21bf', 'VVV', 18],
    ['0xb3846fd356c2149ee8d30b0449088dc74e265459', 'GLMR', 18],
    ['0x43feb74608334dda8c1a6500d185cfc3ea962b83', 'MOVR', 18],
  ],
  4663: [
    ['0x0bd7d308f8e1639fab988df18a8011f41eacad73', 'WETH', 18],
    ['0x5fc5360d0400a0fd4f2af552add042d716f1d168', 'USDG', 6],
  ],
  137: [
    ['0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', 'USDC', 6],
    ['0x2791bca1f2de4661ed88a30c99a7a9449aa84174', 'USDC.e', 6],
    ['0xc2132d05d31c914a87c6611c10748aeb04b58e8f', 'USDT0', 6],
    ['0x7ceb23fd6bc0add59e62ac25578270cff1b9f619', 'WETH', 18],
    ['0x8f3cf7ad23cd3cadbd9735aff958023239c6a063', 'DAI', 18],
    ['0x1bfd67037b42cf73acf2047067bd4f2c47d9bfd6', 'WBTC', 8],
    ['0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270', 'WPOL', 18],
  ],
}
