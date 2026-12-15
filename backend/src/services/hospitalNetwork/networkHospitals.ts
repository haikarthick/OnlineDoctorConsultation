import database from '../../utils/database';
import { ValidationError } from '../../utils/errors';

/**
 * ONE definition of "a hospital of this network": one the network created or attached and has not removed. A member
 * record's hospital_id is NOT proof. `network` is an SQL expression such as $1 - never user input.
 */
export const networkHospitalIdsSql = (network: string): string =>
  `(SELECT nh.id FROM vet_hospitals nh WHERE nh.is_active IS NOT FALSE
      AND ((nh.branch_network_id = ${network} AND nh.is_network_branch = true)
        OR EXISTS (SELECT 1 FROM hospital_network_hospitals j WHERE j.hospital_id = nh.id AND j.network_id = ${network} AND j.is_active = true)))`;

export const NOT_NETWORK_HOSPITAL_MESSAGE =
  "This hospital is not one of the network's hospitals, so nothing was saved. Choose a hospital from the network's list.";

export async function assertNetworkHospital(networkId: string, hospitalId: string): Promise<void> {
  const ok = /^[0-9a-f-]{36}$/i.test(String(hospitalId))
    && (await database.query(`SELECT 1 WHERE $2::uuid IN ${networkHospitalIdsSql('$1')}`, [networkId, hospitalId])).rows.length > 0;
  if (!ok) throw new ValidationError(NOT_NETWORK_HOSPITAL_MESSAGE, undefined, 'HSP_NOT_NETWORK_HOSPITAL');
}
