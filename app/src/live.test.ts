import { MAX_PER_DEVICE, upsertCapped } from './live'

it('keeps the newest entries of each watch and never drops those of another watch', () => {
  let list = [{ id: 0, device_id: 'quiet' }]
  for (let id = 1; id <= MAX_PER_DEVICE + 50; id++) list = upsertCapped(list, { id, device_id: 'busy' })
  expect(list).toHaveLength(MAX_PER_DEVICE + 1)
  expect(list[0].id).toBe(MAX_PER_DEVICE + 50)
  expect(list.some((x) => x.device_id === 'quiet')).toBe(true)
})
