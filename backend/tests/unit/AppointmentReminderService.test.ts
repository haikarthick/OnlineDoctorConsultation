/** VPR-095 / 096: each reminder once, only for confirmed appointments and animals that are alive. */
jest.mock('../../src/utils/database', () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock('../../src/services/NotificationService', () => ({ __esModule: true, default: { createNotification: jest.fn() } }));

import database from '../../src/utils/database';
import NotificationService from '../../src/services/NotificationService';
import Reminders from '../../src/services/AppointmentReminderService';

const query = database.query as jest.Mock;
const notify = NotificationService.createNotification as jest.Mock;

describe('appointment reminders', () => {
  it('tells the owner and remembers what it told', async () => {
    query.mockResolvedValue({ rows: [] });
    query.mockResolvedValueOnce({ rows: [{ id: 'b1', ref: 'b1', userId: 'u', name: 'Ganga', time: '10:30', date: '18-12-2026', vet: 'Meena' }] });
    await expect(Reminders.run()).resolves.toBe(1);
    expect(notify).toHaveBeenCalledWith('u', 'booking', 'Appointment tomorrow at 10:30', expect.stringContaining('Ganga'), 'in_app',
      expect.objectContaining({ reminder: 'day_before', ref: 'b1', bookingId: 'b1' }));
    for (const [sql] of query.mock.calls) {
      expect(sql).toContain("<> 'deceased'");
      expect(sql).toContain("n.metadata->>'reminder' = $1");
    }
  });
});
