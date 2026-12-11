import { lookup as systemLookup } from 'node:dns'
import { BlockList, isIP } from 'node:net'

// IANA special-purpose prefixes, multicast, and obsolete relay ranges.
const restrictedIpv4 = new BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) restrictedIpv4.addSubnet(address, prefix, 'ipv4')

const globalIpv6 = new BlockList()
globalIpv6.addSubnet('2000::', 3, 'ipv6')
const restrictedIpv6 = new BlockList()
for (const [address, prefix] of [
  ['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3ffe::', 16], ['3fff::', 20],
]) restrictedIpv6.addSubnet(address, prefix, 'ipv6')

function isPublicAddress({ address, family }) {
  if (typeof address !== 'string' || isIP(address) !== family || address.includes('%')) return false
  if (family === 4) return !restrictedIpv4.check(address, 'ipv4')
  return family === 6 && globalIpv6.check(address, 'ipv6') && !restrictedIpv6.check(address, 'ipv6')
}

export function createPublicLookup(lookup = systemLookup) {
  return (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses) => {
      if (error) return callback(error)
      const allowed = addresses.filter(isPublicAddress)
      if (!allowed.length) {
        return callback(Object.assign(new Error('Medya sunucusu için genel ağ adresi bulunamadı.'), { code: 'EHOSTUNREACH' }))
      }
      if (options.all) return callback(null, allowed)
      return callback(null, allowed[0].address, allowed[0].family)
    })
  }
}
