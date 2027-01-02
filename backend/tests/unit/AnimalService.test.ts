/**
 * AnimalService unit tests - mock database.
 */
import AnimalService from '../../src/services/AnimalService'
import database from '../../src/utils/database'

jest.mock('../../src/utils/database')
// The protected-wildlife rule (HP-035) has its own tests; here every species may be kept.
jest.mock('../../src/services/WildlifeRule', () => ({ __esModule: true, default: { assertKeepable: jest.fn().mockResolvedValue(undefined) } }))

describe('AnimalService', () => {
  beforeEach(() => jest.clearAllMocks())

  describe('createAnimal', () => {
    it('inserts and returns a new animal', async () => {
      const mockAnimal = {
        id: 'a1',
        name: 'Buddy',
        species: 'Dog',
        ownerId: 'u1',
        uniqueId: 'PET-00001',
      }
      // 2 queries: is the new ID free, then INSERT animal
      ;(database.query as jest.Mock)
        .mockResolvedValueOnce({ rows: [] }) // the ID is free
        .mockResolvedValueOnce({ rows: [mockAnimal] }) // insert

      const result = await AnimalService.createAnimal('u1', { name: 'Buddy', species: 'Dog' })
      expect(result).toBeDefined()
      expect(result.name).toBe('Buddy')
    })
  })

  describe('getAnimal', () => {
    it('returns animal when found', async () => {
      const mockAnimal = { id: 'a1', name: 'Luna', species: 'Cat' }
      ;(database.query as jest.Mock).mockResolvedValue({ rows: [mockAnimal] })

      const result = await AnimalService.getAnimal('a1')
      expect(result).toEqual(mockAnimal)
    })

    it('throws NotFoundError when animal is missing', async () => {
      ;(database.query as jest.Mock).mockResolvedValue({ rows: [] })
      await expect(AnimalService.getAnimal('missing')).rejects.toThrow()
    })
  })

  describe('listAnimalsByOwner', () => {
    it('returns paginated list', async () => {
      ;(database.query as jest.Mock)
        .mockResolvedValueOnce({ rows: [{ count: '2' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'a1' }, { id: 'a2' }] })

      const result = await AnimalService.listAnimalsByOwner('u1', 10, 0)
      expect(result).toBeDefined()
    })
  })

  describe('updateAnimal', () => {
    it('updates and returns the animal', async () => {
      const updated = { id: 'a1', name: 'Buddy Jr.', species: 'Dog' }
      ;(database.query as jest.Mock).mockResolvedValue({ rows: [updated] })

      const result = await AnimalService.updateAnimal('a1', { name: 'Buddy Jr.' })
      expect(result).toBeDefined()
    })
  })

  describe('deleteAnimal', () => {
    it('soft-deletes without throwing', async () => {
      ;(database.query as jest.Mock).mockResolvedValue({ rows: [{ id: 'a1' }] })
      await expect(AnimalService.deleteAnimal('a1')).resolves.not.toThrow()
    })
  })
})
