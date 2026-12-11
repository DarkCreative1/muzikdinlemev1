export function createWorkBudget(limit, code) {
  let active = 0
  return async function run(work) {
    if (active >= limit) {
      const error = new Error('Servis şu anda meşgul. Biraz sonra tekrar deneyin.')
      error.statusCode = 503
      error.code = code
      throw error
    }
    active += 1
    try {
      return await work()
    } finally {
      active -= 1
    }
  }
}

export const runProviderWork = createWorkBudget(16, 'PROVIDER_BUSY')
