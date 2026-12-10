const BASE_URL = process.env.DHL_URL || 'http://localhost:3005';

const sampleAddress = {
  recipient_name: 'Test Receiver',
  street: 'Havenweg',
  house_number: '5',
  postal_code: '4381 AA',
  city: 'Vlissingen',
  country: 'NL',
};

async function runSmokeTest() {
  console.log(`Testing DHL service at ${BASE_URL}...`);

  const health = await fetch(`${BASE_URL}/health`);
  if (!health.ok) throw new Error(`Health check failed: ${health.status}`);
  console.log('1. Health check OK');

  const list = await fetch(`${BASE_URL}/api/shipments`);
  const listBody = await list.json();
  if (!list.ok) throw new Error(`GET /api/shipments failed: ${list.status}`);
  console.log(`2. Listed ${listBody.data.shipments.length} shipments`);

  const legs = [
    { order_number: 'PO-2026-000099', leg: 'hk_to_warehouse' },
    { order_number: 'ORD-2026-000999', leg: 'warehouse_to_printing' },
    { order_number: 'ORD-2026-000999', leg: 'print_to_customer' },
  ];

  for (const item of legs) {
    const bookingData = {
      order_number: item.order_number,
      leg: item.leg,
      product_type: 'Mug',
      size: 'L',
      weight_kg: 1.0,
      ...(item.leg === 'print_to_customer' ? { delivery_address: sampleAddress } : {}),
    };

    const createRes = await fetch(`${BASE_URL}/api/bookings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: bookingData }),
    });
    const created = await createRes.json();
    if (createRes.status !== 201) {
      throw new Error(`Booking failed for ${item.leg}: ${JSON.stringify(created)}`);
    }
    const shipmentId = created.data.shipment_id;

    for (const status of ['picked_up', 'in_transit', 'delivered']) {
      const updateRes = await fetch(`${BASE_URL}/api/shipments/${shipmentId}/status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!updateRes.ok) {
        throw new Error(`Status ${status} failed for ${shipmentId}: ${updateRes.status}`);
      }
    }
    console.log(`3. Leg ${item.leg} (${shipmentId}) booked and moved through picked_up -> in_transit -> delivered`);
  }

  console.log('DHL smoke test passed.');
}

runSmokeTest().catch((err) => {
  console.error('DHL smoke test failed:', err);
  process.exit(1);
});
