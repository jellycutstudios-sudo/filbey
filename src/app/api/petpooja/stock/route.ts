import { NextRequest, NextResponse } from 'next/server';
import { saveStockUpdate } from '@/lib/petpooja';

/**
 * Petpooja Item / Addon In-Stock & Out-of-Stock Webhook
 * Handles both Item On (inStock: true) and Item Off (inStock: false).
 */
export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as Record<string, unknown>;
    saveStockUpdate(payload);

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
