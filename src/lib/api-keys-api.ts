/** The Admin Panel's master API keys (2 Dec 2026). Administrator only. */

import { API_KEYS_ROUTE, type ApiKeyList, type ApiKeyMade, type ApiKeyRequest } from '../../shared/api-keys'

export type { ApiKeyList }

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } })
  } catch {
    throw new Error('The server is not answering.')
  }
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null
  if (!response.ok) throw new Error(body?.error?.message ?? 'The server refused that.')
  return body as T
}

export const getApiKeys = () => call<ApiKeyList>(API_KEYS_ROUTE)
export const makeApiKey = (request: ApiKeyRequest) => call<ApiKeyMade & ApiKeyList>(API_KEYS_ROUTE, { method: 'POST', body: JSON.stringify(request) })
export const removeApiKey = (id: string) => call<ApiKeyList>(`${API_KEYS_ROUTE}/${encodeURIComponent(id)}`, { method: 'DELETE' })
/** A removed or expired key, off the list for good. */
export const deleteApiKey = (id: string) => call<ApiKeyList>(`${API_KEYS_ROUTE}/${encodeURIComponent(id)}/record`, { method: 'DELETE' })
export const saveApiKeyAddress = (id: string, url: string) => call<ApiKeyList>(`${API_KEYS_ROUTE}/${encodeURIComponent(id)}/address`, { method: 'PUT', body: JSON.stringify({ url }) })
/** Sends what has changed to that key's app now, and says how it went. */
export const sendApiKeyNow = (id: string) => call<ApiKeyList>(`${API_KEYS_ROUTE}/${encodeURIComponent(id)}/send`, { method: 'POST' })
