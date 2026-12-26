import { browser } from 'wxt/browser'
import { ClubError } from '../../lib/bookClub'
import type { DirectSettings } from '../../lib/directAi'

export async function message<T = void>(type: string, payload?: object): Promise<T> {
  const response = await browser.runtime.sendMessage({ type, payload })
  if (!response?.success) {
    throw new ClubError(response?.message || '请求失败，请重试', response?.status, response?.retryMs)
  }
  return response as T
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : '操作未完成，请重试'
}

interface ClubSettings extends Partial<DirectSettings> {
  base?: string
  history?: boolean
  direct?: boolean
  key?: string
  model?: string
}

export async function readSettings(): Promise<ClubSettings> {
  const { clubSettings } = await browser.storage.local.get('clubSettings')
  return clubSettings && typeof clubSettings === 'object' ? clubSettings : {}
}
