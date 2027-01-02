import database from '../../src/utils/database';
import vetHospitalService from '../../src/services/VetHospitalService';

jest.mock('../../src/utils/database');
// inviteDoctor sends a real invite email - without this mock (and before the
// test-env guard in EmailService), running this suite locally sent an actual
// email through the developer's Gmail SMTP credentials in .env.
jest.mock('../../src/services/EmailService', () => ({
  __esModule: true,
  default: { send: jest.fn().mockResolvedValue({ messageId: 'test-msg', mode: 'mock' }) }
}));
// The plan's seat rule (VPR-110) has its own tests and runtime journey; here it only has to be asked.
jest.mock('../../src/services/ClinicPlanService', () => ({
  __esModule: true,
  default: { assertSeat: jest.fn().mockResolvedValue(undefined) }
}));
import ClinicPlanService from '../../src/services/ClinicPlanService';

describe('VetHospitalService', () => {
  beforeEach(() => { jest.clearAllMocks(); (database.query as jest.Mock).mockReset(); });

  const mockHospitalRow = {
    id: 'h1', name: 'VetCare Hospital', hospital_type: 'general', registration_number: 'REG001',
    city: 'NYC', state: 'NY', country: 'US', postal_code: '10001',
    gps_latitude: '40.7128', gps_longitude: '-74.0060', phone: '123',
    email: 'h@test.com', is_24_hours: true, has_emergency: true, has_pharmacy: false,
    has_lab: false, has_imaging: false, has_surgery: false, has_icu: false,
    has_ambulance: false, owner_id: 'o1', is_verified: false, is_active: true,
    verification_status: 'pending', total_reviews: '0', total_consultations: '0',
    created_at: '2024-01-01', updated_at: '2024-01-01'
  };

  describe('createHospital', () => {
    it('should create a hospital', async () => {
      (database.query as jest.Mock).mockResolvedValue({ rows: [mockHospitalRow] });
      const result = await vetHospitalService.createHospital('o1', { name: 'VetCare Hospital', hospitalType: 'general', phone: '123', email: 'h@test.com', address: '123 St', city: 'NYC', state: 'NY', country: 'US' });
      expect(result).toBeDefined();
      expect(result).toHaveProperty('id', 'h1');
      expect(result).toHaveProperty('hospitalType', 'general');
    });
  });

  describe('getHospital', () => {
    it('should get a hospital by id', async () => {
      (database.query as jest.Mock).mockResolvedValue({ rows: [mockHospitalRow] });
      const result = await vetHospitalService.getHospital('h1');
      expect(result).toHaveProperty('id', 'h1');
      expect(result).toHaveProperty('hospitalType');
    });

    it('should throw if hospital not found', async () => {
      (database.query as jest.Mock).mockResolvedValue({ rows: [] });
      await expect(vetHospitalService.getHospital('nonexistent')).rejects.toThrow();
    });
  });

  describe('listHospitals', () => {
    it('should list hospitals', async () => {
      (database.query as jest.Mock)
        .mockResolvedValueOnce({ rows: [{ count: '1' }] })        // COUNT
        .mockResolvedValueOnce({ rows: [mockHospitalRow] });       // SELECT
      const result = await vetHospitalService.listHospitals({});
      expect(result.hospitals).toHaveLength(1);
      expect(result.total).toBe(1);
    });
  });

  describe('updateHospital', () => {
    it('should update a hospital', async () => {
      (database.query as jest.Mock).mockResolvedValue({ rows: [{ ...mockHospitalRow, name: 'Updated' }] });
      const result = await vetHospitalService.updateHospital('h1', { name: 'Updated' });
      expect(result).toHaveProperty('id', 'h1');
    });
  });

  describe('deleteHospital', () => {
    it('should soft delete a hospital', async () => {
      (database.query as jest.Mock).mockResolvedValue({ rows: [] });
      await vetHospitalService.deleteHospital('h1');
      expect(database.query).toHaveBeenCalledWith(expect.stringContaining('is_active'), expect.any(Array));
    });
  });

  describe('verifyHospital', () => {
    it('should verify a hospital', async () => {
      (database.query as jest.Mock).mockResolvedValue({ rows: [{ ...mockHospitalRow, is_verified: true, verification_status: 'approved' }] });
      const result = await vetHospitalService.verifyHospital('h1', true, 'Licence checked', 'admin1');
      expect(result).toHaveProperty('isVerified', true);
    });
  });

  describe('addDoctor', () => {
    it('should add a doctor to a hospital', async () => {
      const doctorRow = { id: 'd1', hospital_id: 'h1', doctor_id: 'doc1', hospital_role: 'staff', is_active: true, role: 'veterinarian', checked: true };
      (database.query as jest.Mock).mockResolvedValue({ rows: [doctorRow] });
      const result = await vetHospitalService.addDoctor('h1', { doctorId: 'doc1' });
      expect(result).toBeDefined();
      expect(result).toHaveProperty('hospitalId', 'h1');
    });
  });

  describe('listDoctors', () => {
    it('should list doctors in a hospital', async () => {
      const doctorRow = { id: 'd1', hospital_id: 'h1', doctor_id: 'doc1', hospital_role: 'staff', is_active: true };
      (database.query as jest.Mock).mockResolvedValue({ rows: [doctorRow] });
      const result = await vetHospitalService.listDoctors('h1');
      expect(result).toHaveLength(1);
    });
  });

  describe('removeDoctor', () => {
    it('should soft remove a doctor', async () => {
      (database.query as jest.Mock).mockResolvedValue({ rows: [] });
      await vetHospitalService.removeDoctor('h1', 'doc1');
      expect(database.query).toHaveBeenCalled();
    });
  });

  describe('createDepartment', () => {
    it('should create a department', async () => {
      const deptRow = { id: 'dep1', hospital_id: 'h1', name: 'Surgery', is_active: true };
      (database.query as jest.Mock).mockResolvedValue({ rows: [deptRow] });
      const result = await vetHospitalService.createDepartment('h1', { name: 'Surgery' });
      expect(result).toBeDefined();
      expect(result).toHaveProperty('hospitalId', 'h1');
    });
  });

  describe('listDepartments', () => {
    it('should list departments', async () => {
      const deptRow = { id: 'dep1', hospital_id: 'h1', name: 'Surgery', is_active: true };
      (database.query as jest.Mock).mockResolvedValue({ rows: [deptRow] });
      const result = await vetHospitalService.listDepartments('h1');
      expect(result).toHaveLength(1);
    });
  });

  describe('addService', () => {
    it('should add a service', async () => {
      const svcRow = { id: 's1', hospital_id: 'h1', service_name: 'X-Ray', is_available: true };
      (database.query as jest.Mock).mockResolvedValue({ rows: [svcRow] });
      const result = await vetHospitalService.addService('h1', { serviceName: 'X-Ray', category: 'imaging' });
      expect(result).toBeDefined();
      expect(result).toHaveProperty('serviceName', 'X-Ray');
    });
  });

  describe('listServices', () => {
    it('should list services', async () => {
      const svcRow = { id: 's1', hospital_id: 'h1', service_name: 'X-Ray', is_available: true };
      (database.query as jest.Mock).mockResolvedValue({ rows: [svcRow] });
      const result = await vetHospitalService.listServices('h1');
      expect(result).toHaveLength(1);
    });
  });

  describe('getHospitalStats', () => {
    it('should return hospital statistics', async () => {
      (database.query as jest.Mock)
        .mockResolvedValueOnce({ rows: [{ hospital_role: 'doctor', count: '5' }] })  // doctors grouped
        .mockResolvedValueOnce({ rows: [{ count: '3' }] })                            // departments
        .mockResolvedValueOnce({ rows: [{ category: 'surgery', count: '2' }] });      // services
      const result = await vetHospitalService.getHospitalStats('h1');
      expect(result).toBeDefined();
      expect(result).toHaveProperty('totalDoctors');
    });
  });

  describe('isAdminOrOwner', () => {
    it('should return true for hospital owner', async () => {
      (database.query as jest.Mock).mockResolvedValue({ rows: [{ hospital_role: 'owner' }] });
      const result = await vetHospitalService.isAdminOrOwner('h1', 'u1', 'veterinarian');
      expect(result).toBe(true);
    });
  });

  describe('inviteDoctor', () => {
    it('should create a doctor invite', async () => {
      const invite = { id: 'inv1', hospital_id: 'h1', email: 'doc@test.com' };
      (database.query as jest.Mock)
        .mockResolvedValueOnce({ rows: [] })          // is it the owner's own address
        .mockResolvedValueOnce({ rows: [] })          // check existing invite
        .mockResolvedValueOnce({ rows: [] })          // check existing user
        .mockResolvedValueOnce({ rows: [invite] })    // INSERT invite
        .mockResolvedValueOnce({ rows: [mockHospitalRow] }); // getHospital for email
      const result = await vetHospitalService.inviteDoctor('h1', { email: 'doc@test.com' }, 'u1');
      expect(result).toBeDefined();
      // an invitation takes a seat of the clinic's plan: the seat check runs before the invite is written
      expect(ClinicPlanService.assertSeat).toHaveBeenCalledWith('h1');
    });
  });

  describe('inviteDoctor staff rules (VPR-206/212)', () => {
    it('refuses a staff invitation to a hospital in a network, in words', async () => {
      (database.query as jest.Mock).mockReset();
      (database.query as jest.Mock)
        .mockResolvedValueOnce({ rows: [] })          // not the owner's own address
        .mockResolvedValueOnce({ rows: [{ '?column?': 1 }] }); // the hospital is in a network
      await expect(vetHospitalService.inviteDoctor('h1', { email: 'n@test.com', staffPosition: 'nurse' }, 'u1'))
        .rejects.toMatchObject({ errorCode: 'HSP_INVITE_STANDALONE_ONLY' });
    });
    it('refuses a position a clinic cannot invite for', async () => {
      (database.query as jest.Mock).mockReset();
      await expect(vetHospitalService.inviteDoctor('h1', { email: 'n@test.com', staffPosition: 'wizard' }, 'u1'))
        .rejects.toMatchObject({ errorCode: 'HSP_INVITE_POSITION' });
    });
    it("refuses the owner's own address", async () => {
      (database.query as jest.Mock).mockReset();
      (database.query as jest.Mock).mockResolvedValueOnce({ rows: [{ '?column?': 1 }] });
      await expect(vetHospitalService.inviteDoctor('h1', { email: 'Owner@Test.com', staffPosition: 'nurse' }, 'u1'))
        .rejects.toMatchObject({ errorCode: 'HSP_INVITE_OWN_EMAIL' });
    });
  });

  // VPR-001: an invitation never changes who someone is, and a new vet waits for approval like self sign-up.
  describe('acceptInvite (VPR-001)', () => {
    const bcrypt = require('bcryptjs');
    const invite = { id: 'inv1', hospital_id: 'h1', email: 'Doc@Test.com', status: 'pending',
      expires_at: new Date(Date.now() + 86400000).toISOString(), hospital_role: 'staff', first_name: 'Asha', last_name: 'R' };
    const txQueries: string[] = [];
    const setup = (existing: any | null) => {
      txQueries.length = 0;
      (database.query as jest.Mock).mockImplementation(async (sql: string) => {
        if (/FROM hospital_invites hi/.test(sql)) return { rows: [invite] };
        if (/SELECT role FROM users WHERE LOWER\(email\)/.test(sql)) return { rows: existing ? [{ role: existing.role }] : [] };
        if (/SELECT id, role, password_hash, account_status FROM users/.test(sql)) return { rows: existing ? [existing] : [] };
        if (/SELECT role FROM users WHERE id = \$1 AND role = 'veterinarian'/.test(sql)) return { rows: [{ role: 'veterinarian' }] };
        if (/INSERT INTO hospital_doctors/.test(sql)) return { rows: [{ id: 'hd1', hospital_id: 'h1', doctor_id: 'u1', hospital_role: 'staff' }] };
        if (/FROM vet_hospitals/.test(sql)) return { rows: [mockHospitalRow] };
        return { rows: [] };
      });
      (database as any).transaction = jest.fn(async (cb: any) => cb({ query: jest.fn(async (sql: string) => { txQueries.push(sql); return { rows: /UPDATE hospital_invites/.test(sql) ? [{ id: 'inv1' }] : [] }; }) }));
    };
    const writes = () => (database.query as jest.Mock).mock.calls.map(c => String(c[0])).filter(s => /^\s*(UPDATE|INSERT)/i.test(s));

    it('refuses an email that belongs to a non-vet account and writes nothing (no role change)', async () => {
      setup({ id: 'u1', role: 'pet_owner', password_hash: await bcrypt.hash('Secret#123', 4), account_status: 'active' });
      await expect(vetHospitalService.acceptInvite('tok', 'Secret#123')).rejects.toMatchObject({ errorCode: 'HSP_INVITE_NOT_VET' });
      expect(writes()).toEqual([]);
    });

    it('refuses an admin account the same way, so an invite can never demote an admin', async () => {
      setup({ id: 'u1', role: 'admin', password_hash: await bcrypt.hash('Secret#123', 4), account_status: 'active' });
      await expect(vetHospitalService.acceptInvite('tok', 'Secret#123')).rejects.toMatchObject({ errorCode: 'HSP_INVITE_NOT_VET' });
      expect(writes().some(s => /UPDATE users/i.test(s))).toBe(false);
    });

    it('an existing vet must give their own password; a wrong one joins nothing', async () => {
      setup({ id: 'u1', role: 'veterinarian', password_hash: await bcrypt.hash('Right#1234', 4), account_status: 'active' });
      await expect(vetHospitalService.acceptInvite('tok', 'Wrong#1234')).rejects.toMatchObject({ errorCode: 'HSP_INVITE_PASSWORD_WRONG' });
      // only the wrong try is recorded (the one password lockout, CPW-029); nothing about the clinic or the account is written
      expect(writes().filter(s => !/INSERT INTO audit_logs/.test(s))).toEqual([]);
      expect(writes().some(s => /INSERT INTO audit_logs/.test(s))).toBe(true);
    });

    it('an existing vet with the right password joins without any change to their account', async () => {
      setup({ id: 'u1', role: 'veterinarian', password_hash: await bcrypt.hash('Right#1234', 4), account_status: 'active' });
      const r = await vetHospitalService.acceptInvite('tok', 'Right#1234');
      expect(r.pendingApproval).toBe(false);
      expect(writes().some(s => /UPDATE users/i.test(s))).toBe(false);
      expect(txQueries.some(s => /INSERT INTO hospital_doctors/.test(s))).toBe(true);
    });

    it('a new person must give a registration number', async () => {
      setup(null);
      await expect(vetHospitalService.acceptInvite('tok', 'Secret#123', '  ')).rejects.toMatchObject({ errorCode: 'HSP_INVITE_LICENCE_REQUIRED' });
      expect((database as any).transaction).not.toHaveBeenCalled();
    });

    it('a new person is created as a vet WAITING FOR APPROVAL with their registration number', async () => {
      setup(null);
      const r = await vetHospitalService.acceptInvite('tok', 'Secret#123', 'KA-VC-1234', true);
      expect(r.pendingApproval).toBe(true);
      expect(txQueries.find(s => /INSERT INTO users/.test(s))).toMatch(/'veterinarian', false, 'pending_approval'/);
      expect(txQueries.some(s => /INSERT INTO vet_profiles/.test(s))).toBe(true);
    });

    it('tells the screen what kind of account the invited email has', async () => {
      setup({ id: 'u1', role: 'farmer', password_hash: 'x', account_status: 'active' });
      const inv = await vetHospitalService.getInviteByToken('tok');
      expect(inv.account_kind).toBe('other');
    });
  });

  describe('listInvites', () => {
    it('should list hospital invites', async () => {
      (database.query as jest.Mock).mockResolvedValue({ rows: [{ id: 'inv1' }] });
      const result = await vetHospitalService.listInvites('h1');
      expect(result).toHaveLength(1);
    });
  });
});
