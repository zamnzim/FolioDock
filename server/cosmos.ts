import { cosmosYield } from './yields.ts'
import { cosmos, stripAddress, type Network, type Position } from '../shared/model.ts'
import { coin, firstAvailable, num, ProviderError, request } from './providers.ts'

// Mainnet REST endpoints only. Keep the registry static so a provider response
// can never redirect the server to an arbitrary host.
const rest: Record<string, string[]> = {
  injective: ['lcd.injective.network', 'sentry.lcd.injective.network', 'injective-api.polkachu.com'],
  cosmos: ['cosmos-rest.publicnode.com', 'cosmos-api.polkachu.com'],
  osmo: ['osmosis-rest.publicnode.com', 'rest-osmosis.ecostake.com'],
  axelar: ['axelar-lcd.qubelabs.io', 'axelar-api.polkachu.com'],
  stride: ['stride-api.polkachu.com'],
  dydx: ['dydx-api.polkachu.com'],
  stargaze: ['stargaze-api.polkachu.com'],
  secret_network: ['secretnetwork-api.polkachu.com'],
  persistence: ['persistence-mainnet-rest.cosmonautstakes.com'],
  coreum: ['rest-01.mainnet-1.tx.org', 'rest-02.mainnet-1.tx.org'],
  mantra: ['api.mantrachain.io'],
  crypto_org: ['rest-cryptoorgchain.ecostake.com'],
  babylon: ['babylon-api.polkachu.com', 'api.babylon.validatus.com'],
  xion: ['api.xion-mainnet-1.burnt.com', 'verona-api.polkachu.com'],
  quicksilver: ['quicksilver-api.polkachu.com'],
  zenrock: ['zenrock-api.polkachu.com'],
  desmos: ['api.mainnet.desmos.network', 'desmos-rest.staketab.org'],
}

type Validator = { validator_address: string }
type Delegation = { delegation: Validator; balance: { amount: string; denom: string } }
type Unbonding = Validator & { entries: { balance: string }[] }

async function pages<T>(url: string, field: string) {
  const rows: T[] = []
  const seen = new Set<string>()
  let key = ''
  do {
    const response = await request(url + (key ? '?pagination.key=' + encodeURIComponent(key) : ''))
    if (!Array.isArray(response[field])) throw new ProviderError('Invalid staking data.')
    rows.push(...response[field])
    key = response.pagination?.next_key
    if (key && (typeof key !== 'string' || seen.has(key) || seen.size >= 24))
      throw new ProviderError('Incomplete staking data.')
    seen.add(key)
  } while (key)
  return rows
}

export function cosmosHosts(id: string) {
  const hosts = [...(rest[id] ?? [])]
  const directory = 'rest.cosmos.directory/' + cosmos[id][0]
  if (id === 'injective') hosts.splice(1, 0, directory)
  else hosts.unshift(directory)
  return hosts
}
export async function cosmosBalance(n: Network, address: string, warnings: string[], previous: Position[]) {
  const [, denom, decimals] = cosmos[n.id]
  const unit = 10 ** decimals
  const hosts = cosmosHosts(n.id)
  const a = encodeURIComponent(address)
  const validators = new Map<string, string>()
  const pending = new Map<string, number>()
  const position = (validator: string, category: string, amount: number) => {
    if (!validator) throw new ProviderError('Missing staking validator.')
    return {
      ...coin(n.symbol, amount / unit, n.name, category + ' · ' + stripAddress(validator)),
      id: n.id + '-' + category + '-' + validator,
      protocol: n.name,
      validator,
      poolName: previous.find((x) => x.validator === validator)?.poolName,
      category,
    }
  }
  const sources: [string, (base: string) => Promise<Position[]>][] = [
    [
      'Balance',
      async (base) => {
        const { balance } = await request(base + '/bank/v1beta1/balances/' + a + '/by_denom?denom=' + denom)
        if (balance.denom && balance.denom !== denom) throw new ProviderError('Incorrect denomination.')
        return [coin(n.symbol, num(balance.amount) / unit, n.name, n.name)]
      },
    ],
    [
      'Staking',
      async (base) => {
        const rows = await pages<Delegation>(
          base + '/staking/v1beta1/delegations/' + a,
          'delegation_responses',
        )
        return rows.map(({ delegation, balance }) => {
          if (balance.denom !== denom) throw new ProviderError('Incorrect staking denomination.')
          const p = position(delegation.validator_address, 'Staking', num(balance.amount))
          validators.set(p.id, delegation.validator_address)
          return p
        })
      },
    ],
    [
      'Unbonding',
      async (base) => {
        const rows = await pages<Unbonding>(
          base + '/staking/v1beta1/delegators/' + a + '/unbonding_delegations',
          'unbonding_responses',
        )
        return rows.map((r) =>
          position(
            r.validator_address,
            'Unbonding',
            r.entries.reduce((s, e) => s + num(e.balance), 0),
          ),
        )
      },
    ],
    [
      'Rewards',
      async (base) => {
        const { total, rewards } = await request(base + '/distribution/v1beta1/delegators/' + a + '/rewards')
        if (!Array.isArray(total)) throw new ProviderError('Invalid rewards.')
        if (Array.isArray(rewards))
          for (const row of rewards) {
            const amount = row.reward?.find((t: { denom: string }) => t.denom === denom)?.amount
            if (amount != null) pending.set(row.validator_address, num(amount) / unit)
          }
        const reward = total.find((r) => r.denom === denom)
        return reward
          ? [
              {
                ...coin(n.symbol, num(reward.amount) / unit, n.name, 'Pending staking rewards'),
                id: n.id + '-rewards',
                protocol: n.name,
                category: 'Rewards',
              },
            ]
          : []
      },
    ],
  ]
  const results = await Promise.allSettled(
    sources.map(([label, read]) =>
      firstAvailable(
        n.name + ' ' + label,
        hosts.map((h) => () => read('https://' + h + '/cosmos')),
      ),
    ),
  )
  if (results.every((r) => r.status === 'rejected'))
    throw new ProviderError('Cannot load ' + n.name + ' balances or staking.')
  const ps = results.flatMap((result, i) => {
    if (result.status === 'fulfilled') return result.value.filter((p) => p.quantity !== 0)
    const category = sources[i][0]
    const stale = previous.filter((p) => !p.manual && (i === 0 ? !p.protocol : p.category === category))
    warnings.push(
      n.name +
        ' ' +
        category.toLowerCase() +
        ' unavailable.' +
        (stale.length ? ' Showing previous balances.' : ''),
    )
    return stale
  })
  if (results[1].status === 'fulfilled')
    await cosmosYield(ps, previous, validators, pending, hosts[0]).catch(() => {})
  return ps
}
