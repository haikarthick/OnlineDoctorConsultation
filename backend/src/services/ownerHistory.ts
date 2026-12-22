/**
 * VPR-243: whose "my animals' prescriptions, certificates, records" list does a row belong in? A row copies the owner it was
 * issued to; that copy keeps meaning "issued to". After an animal changes owner (VPR-056, animals.owner_since) its history
 * follows it: the CURRENT owner sees every row of the animal, and the previous owner no longer sees the rows issued to them
 * before the change. A row with no animal (a group or herd prescription) stays with the person it was issued to, and so does
 * every row of an animal that never changed owner (farm team members included).
 * `issuedTo`, `createdAt`, `animalId` are SQL column expressions; `me` is a placeholder such as $1 - never user input.
 */
export const mineByOwnerSql = (issuedTo: string, createdAt: string, animalId: string, me: string): string =>
  `(EXISTS (SELECT 1 FROM animals cur WHERE cur.id = ${animalId} AND cur.owner_id = ${me})
    OR (${issuedTo} = ${me} AND NOT EXISTS (SELECT 1 FROM animals moved WHERE moved.id = ${animalId}
          AND moved.owner_since IS NOT NULL AND moved.owner_since > ${createdAt} AND moved.owner_id IS DISTINCT FROM ${me})))`;
