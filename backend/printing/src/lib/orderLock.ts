// US-PR-09 (review of #234): one DHL booking per order, even when two operators click "Printed" at the same moment.
// Without this, both clicks could see "all jobs printed, nothing booked yet" and both book DHL.
// Work for the SAME order runs one after the other; work for different orders still runs at the same time.
// This works because printing runs as one service (one Node.js process).

// Per order number: the work that is running or waiting for that order
const workPerOrder = new Map<string, Promise<unknown>>();

export async function oneAtATimePerOrder<T>(orderNumber: string, work: () => Promise<T>): Promise<T> {
  const previousWork = workPerOrder.get(orderNumber) ?? Promise.resolve();
  // Start after the previous work for this order, also when that work failed
  const thisWork = previousWork.catch(() => undefined).then(work);
  workPerOrder.set(orderNumber, thisWork);

  try {
    return await thisWork;
  } finally {
    // Clean up when nothing new is waiting for this order, so the list does not grow forever
    if (workPerOrder.get(orderNumber) === thisWork) {
      workPerOrder.delete(orderNumber);
    }
  }
}
