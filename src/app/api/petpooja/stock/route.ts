import { NextRequest, NextResponse } from 'next/server';
import { getOutOfStockItemsAsync, saveStockUpdateAsync } from '@/lib/petpooja';

/**
 * Petpooja Item / Addon In-Stock & Out-of-Stock Webhook
 * Handles both Item On (inStock: true) and Item Off (inStock: false).
 */
export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as Record<string, unknown>;
    await saveStockUpdateAsync(payload);
    console.log('[Petpooja Stock Update]', JSON.stringify(payload));

    return NextResponse.json({
      code: 200,
      status: 'success',
      message: 'Stock status updated successfully',
    });
  } catch (err) {
    console.error('[Petpooja Stock Update error]:', err);
    return NextResponse.json(
      {
        code: 400,
        status: 'failed',
        message: 'Stock status not updated successfully',
      },
      { status: 400 }
    );
  }
}

export async function GET() {
  return NextResponse.json(await getOutOfStockItemsAsync());
}
