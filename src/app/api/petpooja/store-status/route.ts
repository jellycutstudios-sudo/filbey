import { NextRequest, NextResponse } from 'next/server';
import { getStoreStatusStateAsync, setStoreStatusStateAsync } from '@/lib/petpooja';

/**
 * Petpooja Get Store Status & Update Store Status Webhook
 */
export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      restID?: string;
      store_status?: number | string;
      turn_on_time?: string;
      reason?: string;
    };

    // Update Store Status when store_status is provided
    if (body.store_status !== undefined && body.store_status !== null && body.store_status !== '') {
      const nextStatus = String(body.store_status);
      await setStoreStatusStateAsync({
        store_status: nextStatus,
        turn_on_time: body.turn_on_time || '',
        reason: body.reason || '',
      });
      console.log('[Petpooja Store Status Updated]', JSON.stringify({ store_status: nextStatus, reason: body.reason }));
      return NextResponse.json({
        http_code: 200,
        status: 'success',
        message: `Store Status updated successfully for store ${body.restID || ''}`.trim(),
      });
    }

    // Otherwise Get Store Status
    const current = await getStoreStatusStateAsync();
    return NextResponse.json({
      http_code: 200,
      status: 'success',
      store_status: current.store_status,
      message: 'Store Delivery Status fetched successfully',
    });
  } catch (err) {
    console.error('[Petpooja Store Status error]:', err);
    return NextResponse.json(
      {
        http_code: 400,
        status: 'failed',
        message: 'Failed to process store status request',
      },
      { status: 400 }
    );
  }
}

export async function GET() {
  return NextResponse.json(await getStoreStatusStateAsync());
}
