import { NextResponse, NextRequest } from 'next/server';
import bcrypt from 'bcryptjs';
import { verifySessionToken, SESSION_COOKIE_NAME } from '@/lib/serverAuth';
import { supabaseServer } from '@/lib/supabaseServer';
import { logAuditEvent } from '@/lib/auditLog';
import { invalidateUserMapCache } from '@/lib/userCache';

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (!sessionCookie) {
      return NextResponse.json({ success: false, error: 'Unauthorized.' }, { status: 401 });
    }

    const session = await verifySessionToken(sessionCookie);
    if (!session || (session.role !== 'Super Admin' && session.role !== 'Admin')) {
      return NextResponse.json(
        { success: false, error: 'Forbidden. Administrator privileges required.' },
        { status: 403 }
      );
    }

    const { id } = await params;
    if (!id) {
      return NextResponse.json(
        { success: false, error: 'User ID is required.' },
        { status: 400 }
      );
    }

    // Fetch target user to check permissions
    const { data: targetUser, error: fetchErr } = await supabaseServer
      .from('app_users')
      .select('id, username, full_name, role')
      .eq('id', id)
      .maybeSingle();

    if (fetchErr || !targetUser) {
      return NextResponse.json(
        { success: false, error: 'Target user not found.' },
        { status: 404 }
      );
    }

    // Guardrail: Admins can ONLY modify Faculty accounts (cannot edit Super Admin or another Admin)
    if (session.role === 'Admin') {
      if (targetUser.role === 'Super Admin' || targetUser.role === 'Admin') {
        return NextResponse.json(
          { success: false, error: 'Forbidden. Admins can only modify Faculty accounts.' },
          { status: 403 }
        );
      }
    }

    const body = await request.json();
    const updatePayload: Record<string, unknown> = {};

    if (body.full_name !== undefined) updatePayload.full_name = body.full_name.trim();
    if (body.department !== undefined) updatePayload.department = body.department.trim();
    if (body.email !== undefined) updatePayload.email = body.email ? body.email.trim().toLowerCase() : null;

    if (body.username !== undefined) {
      if (targetUser.username.toLowerCase() === 'admin') {
        return NextResponse.json(
          { success: false, error: 'The primary system admin login ID cannot be renamed.' },
          { status: 400 }
        );
      }
      const newUsername = body.username.trim().toLowerCase();
      if (!/^[a-zA-Z0-9._-]{3,30}$/.test(newUsername)) {
        return NextResponse.json(
          { success: false, error: 'Username must be 3-30 characters with letters, numbers, dot, underscore, or hyphen.' },
          { status: 400 }
        );
      }
      if (newUsername !== targetUser.username.toLowerCase()) {
        const { data: existingUser } = await supabaseServer
          .from('app_users')
          .select('id')
          .ilike('username', newUsername)
          .neq('id', id)
          .maybeSingle();

        if (existingUser) {
          return NextResponse.json(
            { success: false, error: `Login ID / Username "${newUsername}" is already in use by another account.` },
            { status: 409 }
          );
        }
        updatePayload.username = newUsername;
      }
    }
    
    if (body.role !== undefined) {
      if (session.role === 'Admin') {
        if (body.role !== 'Faculty') {
          return NextResponse.json(
            { success: false, error: 'Forbidden. Admins cannot change roles to Admin or Super Admin.' },
            { status: 403 }
          );
        }
        updatePayload.role = 'Faculty';
      } else {
        if (targetUser.role === 'Super Admin' && body.role !== 'Super Admin') {
          const { count: superAdminCount } = await supabaseServer
            .from('app_users')
            .select('*', { count: 'exact', head: true })
            .eq('role', 'Super Admin')
            .eq('is_active', true);

          if ((superAdminCount || 0) <= 1) {
            return NextResponse.json(
              { success: false, error: 'Cannot demote the only remaining active Super Admin account.' },
              { status: 400 }
            );
          }
        }
        // Super Admin can assign Super Admin, Admin, or Faculty
        if (body.role === 'Super Admin') {
          updatePayload.role = 'Super Admin';
        } else if (body.role === 'Admin') {
          updatePayload.role = 'Admin';
        } else {
          updatePayload.role = 'Faculty';
        }
      }
    }

    if (body.is_active !== undefined) {
      const targetIsActive = Boolean(body.is_active);
      if (!targetIsActive && targetUser.username.toLowerCase() === 'admin') {
        return NextResponse.json(
          { success: false, error: 'The primary system administrator account cannot be deactivated.' },
          { status: 400 }
        );
      }
      if (!targetIsActive && targetUser.role === 'Super Admin') {
        const { count: superAdminCount } = await supabaseServer
          .from('app_users')
          .select('*', { count: 'exact', head: true })
          .eq('role', 'Super Admin')
          .eq('is_active', true);

        if ((superAdminCount || 0) <= 1) {
          return NextResponse.json(
            { success: false, error: 'Cannot deactivate the only remaining active Super Admin account.' },
            { status: 400 }
          );
        }
      }
      updatePayload.is_active = targetIsActive;
    }

    // Password reset support
    if (body.password && typeof body.password === 'string' && body.password.trim().length >= 6) {
      updatePayload.password_hash = await bcrypt.hash(body.password.trim(), 10);
    }

    if (Object.keys(updatePayload).length === 0) {
      return NextResponse.json({ success: false, error: 'No fields provided to update.' }, { status: 400 });
    }

    const { data: updatedUser, error } = await supabaseServer
      .from('app_users')
      .update(updatePayload)
      .eq('id', id)
      .select('id, username, full_name, email, role, department, is_active')
      .single();

    if (error) throw error;

    logAuditEvent({
      action: updatePayload.password_hash ? 'RESET_USER_PASSWORD' : 'UPDATE_USER_PROFILE',
      targetType: 'system',
      targetId: id,
      actorId: session.username,
      details: {
        updatedFields: Object.keys(updatePayload).filter(k => k !== 'password_hash'),
        hasPasswordReset: Boolean(updatePayload.password_hash),
      },
    });

    invalidateUserMapCache();

    return NextResponse.json({
      success: true,
      user: updatedUser,
      message: 'User updated successfully.',
    });
  } catch (error: unknown) {
    console.error('[PATCH /api/users/[id] ERROR]', error);
    const message = error instanceof Error ? error.message : 'Failed to update user.';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}

export { PATCH as PUT };

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (!sessionCookie) {
      return NextResponse.json({ success: false, error: 'Unauthorized.' }, { status: 401 });
    }

    const session = await verifySessionToken(sessionCookie);
    if (!session || (session.role !== 'Super Admin' && session.role !== 'Admin')) {
      return NextResponse.json(
        { success: false, error: 'Forbidden. Administrator privileges required.' },
        { status: 403 }
      );
    }

    const { id } = await params;
    if (!id) {
      return NextResponse.json(
        { success: false, error: 'User ID is required.' },
        { status: 400 }
      );
    }

    // Fetch user to verify they are not deleting themselves and check permissions
    const { data: targetUser } = await supabaseServer
      .from('app_users')
      .select('id, username, full_name, role')
      .eq('id', id)
      .single();

    if (!targetUser) {
      return NextResponse.json(
        { success: false, error: 'User not found.' },
        { status: 404 }
      );
    }

    if (targetUser.username.toLowerCase() === session.username.toLowerCase()) {
      return NextResponse.json(
        { success: false, error: 'You cannot delete your own active administrator account.' },
        { status: 400 }
      );
    }

    if (targetUser.username.toLowerCase() === 'admin') {
      return NextResponse.json(
        { success: false, error: 'The primary system administrator account cannot be deleted.' },
        { status: 403 }
      );
    }

    if (targetUser.role === 'Super Admin') {
      const { count: superAdminCount } = await supabaseServer
        .from('app_users')
        .select('*', { count: 'exact', head: true })
        .eq('role', 'Super Admin');

      if ((superAdminCount || 0) <= 1) {
        return NextResponse.json(
          { success: false, error: 'Cannot delete the only remaining Super Admin account.' },
          { status: 400 }
        );
      }
    }

    // Guardrail: Admins can ONLY delete Faculty accounts
    if (session.role === 'Admin') {
      if (targetUser.role === 'Super Admin' || targetUser.role === 'Admin') {
        return NextResponse.json(
          { success: false, error: 'Forbidden. Admins can only delete Faculty accounts.' },
          { status: 403 }
        );
      }
    }

    const { error } = await supabaseServer
      .from('app_users')
      .delete()
      .eq('id', id);

    if (error) throw error;

    logAuditEvent({
      action: 'DELETE_USER',
      targetType: 'system',
      targetId: id,
      actorId: session.username,
      details: { deleted_username: targetUser?.username },
    });

    invalidateUserMapCache();

    return NextResponse.json({
      success: true,
      message: `User ${targetUser?.full_name || id} deleted successfully.`,
    });
  } catch (error: unknown) {
    console.error('[DELETE /api/users/[id] ERROR]', error);
    const message = error instanceof Error ? error.message : 'Failed to delete user.';
    return NextResponse.json(
      { success: false, error: message },
      { status: 500 }
    );
  }
}
