export const emojis = [
  '🌊',
  '🚀',
  '🦊',
  '🐳',
  '🐙',
  '🪐',
  '🌙',
  '✨',
  '🐼',
  '🐉',
  '🐈',
  '🦉',
  '🦁',
  '🐸',
  '🐧',
  '🐢',
  '🍉',
  '🥑',
  '🌵',
  '🌻',
  '💎',
  '⚡',
  '🔥',
  '🎯',
  '🧭',
  '🏔️',
  '🌈',
  '🎮',
  '🛸',
  '🧑‍🚀',
  '🎧',
  '🪴',
] as const
export type Avatar = { emoji: string } | { nft: string }
export type Method = { id: string; kind: 'totp' | 'passkey'; name: string }
export type UserView = {
  username: string
  admin: boolean
  avatar: Avatar
  methods: Method[]
  backups: number
}
export type ArtworkChoice = { nft: string; name: string; portfolio: string }
