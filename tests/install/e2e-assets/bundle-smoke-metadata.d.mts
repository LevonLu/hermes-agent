import type { ChannelBuildRequest, InstallStamp } from '../../../apps/desktop/electron/install-stamp'

export function verifyBundleStamp(stamp: InstallStamp, options: {
  commit: string
  platform: string
  tag?: string
  channelRequest?: ChannelBuildRequest | null
  variant?: string
}): string
