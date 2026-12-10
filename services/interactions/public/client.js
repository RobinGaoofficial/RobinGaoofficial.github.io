export function client(base) {
  return async (path, body, method = body === undefined ? 'GET' : 'POST') => {
    const file = body instanceof Blob;
    const response = await fetch(base + '/api/v1' + path, {
      method,
      credentials: 'include',
      headers: file || body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: file ? body : JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const data = await response.json();
    if (!response.ok) throw Object.assign(Error(data.error || '请求失败'), { status: response.status });
    return data;
  };
}
