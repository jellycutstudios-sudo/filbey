import { NextRequest, NextResponse } from 'next/server';
import { getOrderCallbacks, saveOrderCallback } from '@/lib/petpooja';

/**
 * Petpooja Order Status Callback Endpoint
 * Receives real-time updates from Petpooja POS:
 * status: -1 (Cancelled), 1/2/3 (Accepted), 4 (Dispatched), 5 (Food Ready), 10 (Delivered)
 */
export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as Record<string, unknown>;
    saveOrderCallback(payload);

    return NextResponse.json({
      success: '1',
      status: 'success',
      message: 'Order status callback received.',
      orderID: payload.orderID ?? '',
    });
  } catch (err) {
    console.error('[Petpooja Order Callback error]:', err);
    return NextResponse.json(
      { success: '0', status: 'failed', message: 'Invalid callback payload.' },
      { status: 400 }
    );
  }
}

export async function GET() {
  return NextResponse.json({
    callbacks: getOrderCallbacks(),
  });
}
