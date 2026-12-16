// Business rule: a reservation_ref looks like RES-000881 (warehouse ERD): "RES-" and a 6-digit number
export function formatReservationRef(sequenceNumber: number): string {
  return `RES-${String(sequenceNumber).padStart(6, '0')}`;
}
