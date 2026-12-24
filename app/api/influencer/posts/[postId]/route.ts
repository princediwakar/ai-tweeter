import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@vercel/postgres';
import { getUserIdFromRequest } from '@/lib/auth';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ postId: string }> }
) {
  try {
    const userId = await getUserIdFromRequest(request);
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { postId } = await params;
    const body = await request.json();

    const check = await sql`
      SELECT p.id FROM posts p
      JOIN influencers i ON p.influencer_id = i.id
      WHERE p.id = ${postId} AND i.user_id = ${userId}
      LIMIT 1
    `;
    if (check.rows.length === 0) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    const fields: string[] = [];
    const values: unknown[] = [];
    let i = 1;
    if (typeof body.content === 'string') {
      fields.push(`content = $${i++}`);
      values.push(body.content);
    }
    if (body.status === 'draft' || body.status === 'ready') {
      fields.push(`status = $${i++}`);
      values.push(body.status);
      if (body.status === 'ready') {
        fields.push('error_message = NULL');
      }
    }
    if (typeof body.scheduled_for === 'string') {
      const dt = new Date(body.scheduled_for);
      if (!Number.isNaN(dt.getTime())) {
        fields.push(`scheduled_for = $${i++}`);
        values.push(dt.toISOString());
      }
    }

    if (fields.length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
    }

    fields.push('updated_at = NOW()');
    values.push(postId);

    const res = await sql.query(
      `UPDATE posts SET ${fields.join(', ')} WHERE id = $${i} RETURNING *`,
      values as any[]
    );
    return NextResponse.json({ post: res.rows[0] });
  } catch (err) {
    console.error('[PATCH /api/influencer/posts/[postId]]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Failed to update post' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ postId: string }> }
) {
  const userId = await getUserIdFromRequest(request);
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { postId } = await params;

  const del = await sql`
    DELETE FROM posts p
    USING influencers i
    WHERE p.id = ${postId}
      AND p.influencer_id = i.id
      AND i.user_id = ${userId}
    RETURNING p.id
  `;
  if (del.rows.length === 0) {
    return NextResponse.json({ error: 'Post not found' }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
