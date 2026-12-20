import { useState } from 'react';
import { AdminLayout } from '@/components/admin/AdminLayout';
import {
  addStaffUser,
  getPortalUsers,
  PortalUser,
  togglePortalUserStatus,
  updatePortalUser,
} from '@/lib/usersService';

export function UserManagement() {
  const [users, setUsers] = useState<PortalUser[]>(() => getPortalUsers());

  // Add Staff modal
  const [showAdd, setShowAdd] = useState(false);
  const [addForm, setAddForm] = useState({ name: '', email: '', phone: '' });
  const [addError, setAddError] = useState('');
  const [tempPasswordBanner, setTempPasswordBanner] = useState<{
    email: string;
    password: string;
  } | null>(null);

  // Edit modal
  const [editUser, setEditUser] = useState<PortalUser | null>(null);
  const [editForm, setEditForm] = useState({ name: '', phone: '' });

  const handleAddStaff = (e: React.FormEvent) => {
    e.preventDefault();
    setAddError('');
    if (!addForm.name.trim() || !addForm.email.trim() || !addForm.phone.trim()) {
      setAddError('Full name, email, and phone number are required.');
      return;
    }

    const res = addStaffUser(addForm);
    if (res.ok === false) {
      setAddError(res.error);
      return;
    }

    setUsers(res.users);
    setTempPasswordBanner({ email: res.user.email, password: res.tempPassword });
    setAddForm({ name: '', email: '', phone: '' });
    setShowAdd(false);
  };

  const openEdit = (u: PortalUser) => {
    setEditUser(u);
    setEditForm({ name: u.name, phone: u.phone });
  };

  const handleSaveEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editUser || !editForm.name.trim() || !editForm.phone.trim()) return;
    setUsers(updatePortalUser(editUser.id, editForm));
    setEditUser(null);
  };

  const handleToggleStatus = (u: PortalUser) => {
    if (u.role === 'owner') return;
    setUsers(togglePortalUserStatus(u.id));
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h1 className="text-2xl font-serif font-bold text-[#221C1A]">Portal Users</h1>
            <p className="text-xs text-[#6B5D54] mt-1">
              Manage Owner and Staff portal accounts.
            </p>
          </div>
          <button
            onClick={() => {
              setAddError('');
              setShowAdd(true);
            }}
            className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold transition-colors"
          >
            + Add staff
          </button>
        </div>

        {/* One-time temporary password banner */}
        {tempPasswordBanner && (
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs text-emerald-900">
              <p className="font-bold">Staff account created for {tempPasswordBanner.email}</p>
              <p className="mt-1">
                Temporary password (shown once):{' '}
                <span className="font-mono font-bold bg-white px-2 py-0.5 rounded border border-emerald-200">
                  {tempPasswordBanner.password}
                </span>
              </p>
            </div>
            <button
              onClick={() => setTempPasswordBanner(null)}
              className="text-xs font-semibold text-emerald-800 hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Users Table */}
        <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#EBE5DF] text-[11px] font-bold uppercase tracking-wider text-stone-400">
                <th className="py-3 px-4">Name</th>
                <th className="py-3 px-4">Email / Phone</th>
                <th className="py-3 px-4">Role</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Joined Date</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-xs">
              {users.map((u) => (
                <tr key={u.id} className="hover:bg-[#FAF7F2]/60">
                  <td className="py-3 px-4 font-semibold text-[#221C1A]">{u.name}</td>
                  <td className="py-3 px-4">
                    <div className="text-[#221C1A]">{u.email}</div>
                    <div className="text-[11px] text-stone-500">{u.phone}</div>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold capitalize ${
                        u.role === 'owner'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-blue-100 text-blue-700'
                      }`}
                    >
                      {u.role}
                    </span>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`inline-flex px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                        u.status === 'Active'
                          ? 'bg-emerald-100 text-emerald-700'
                          : 'bg-stone-100 text-stone-600'
                      }`}
                    >
                      {u.status}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-stone-600">{u.joinedDate}</td>
                  <td className="py-3 px-4 text-right space-x-2">
                    <button
                      onClick={() => openEdit(u)}
                      className="px-3 py-1 rounded-lg border border-[#EBE5DF] text-xs font-semibold text-[#221C1A] hover:bg-[#FAF7F2]"
                    >
                      Edit
                    </button>
                    {u.role !== 'owner' && (
                      <button
                        onClick={() => handleToggleStatus(u)}
                        className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                          u.status === 'Active'
                            ? 'border border-red-200 text-red-600 hover:bg-red-50'
                            : 'border border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                        }`}
                      >
                        {u.status === 'Active' ? 'Deactivate' : 'Activate'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add Staff Modal */}
      {showAdd && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleAddStaff}
            className="bg-white rounded-2xl border border-[#EBE5DF] p-6 w-full max-w-md space-y-4"
          >
            <h3 className="text-base font-bold text-[#221C1A]">Add Staff</h3>
            <p className="text-xs text-stone-600 bg-[#FAF7F2] rounded-xl p-3 border border-[#EBE5DF]">
              Role: Staff. Can handle sales and orders. View-only access to products and inventory.
            </p>
            {addError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {addError}
              </div>
            )}
            <div>
              <label className="block text-[11px] font-bold uppercase text-stone-400 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                value={addForm.name}
                onChange={(e) => setAddForm({ ...addForm, name: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                placeholder="Maria Santos"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-stone-400 mb-1">
                Email *
              </label>
              <input
                type="email"
                value={addForm.email}
                onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                placeholder="maria@jacoh.com"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-stone-400 mb-1">
                Phone Number *
              </label>
              <input
                type="text"
                value={addForm.phone}
                onChange={(e) => setAddForm({ ...addForm, phone: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
                placeholder="09171234567"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAdd(false)}
                className="px-4 py-2 rounded-xl border border-[#EBE5DF] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#B86544] text-white text-xs font-semibold"
              >
                Create Staff Account
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit User Modal */}
      {editUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-white rounded-2xl border border-[#EBE5DF] p-6 w-full max-w-sm space-y-4"
          >
            <h3 className="text-base font-bold text-[#221C1A]">Edit User</h3>
            <div>
              <label className="block text-[11px] font-bold uppercase text-stone-400 mb-1">
                Full Name *
              </label>
              <input
                type="text"
                required
                value={editForm.name}
                onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase text-stone-400 mb-1">
                Phone Number *
              </label>
              <input
                type="text"
                required
                value={editForm.phone}
                onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditUser(null)}
                className="px-4 py-2 rounded-xl border border-[#EBE5DF] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#B86544] text-white text-xs font-semibold"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
}

export default UserManagement;
