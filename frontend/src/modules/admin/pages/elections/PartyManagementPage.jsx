/**
 * PartyManagementPage
 * Manage political parties (CRUD operations)
 */

import React, { useState, useEffect } from 'react';
import { Container } from '../../../../components/layout';
import { Link } from 'react-router-dom';
import { LoadingSpinner, Modal, Icon, PageHeader } from '../../../../components/common';
import { electionService } from '../../../../services';
import { useTableSort } from '../../../../hooks/useTableSort';
import { SortableHeader } from '../../../../components/common/SortableHeader';
import '../../styles/admin-elections.css';

const PartyManagementPage = () => {
  const [parties, setParties] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all'); // all, active, inactive
  const [showForm, setShowForm] = useState(false);
  const [editingParty, setEditingParty] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    color: '#2563eb',
    is_active: true
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchParties();
  }, [filter]);

  const fetchParties = async () => {
    try {
      setLoading(true);
      const response = await electionService.getAllParties();
      let allParties = response.data || [];
      
      // Apply filter
      if (filter === 'active') {
        allParties = allParties.filter(p => p.is_active);
      } else if (filter === 'inactive') {
        allParties = allParties.filter(p => !p.is_active);
      }
      
      setParties(allParties);
    } catch (error) {
      console.error('Error fetching parties:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : value
    }));
    // Clear error for this field
    if (errors[name]) {
      setErrors(prev => {
        const newErrors = { ...prev };
        delete newErrors[name];
        return newErrors;
      });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) {
      return;
    }
    setErrors({});

    try {
      // Validate
      if (!formData.name.trim()) {
        setErrors({ name: 'Name is required' });
        return;
      }

      setSaving(true);

      const submitData = {
        name: formData.name.trim(),
        description: formData.description.trim(),
        color: formData.color,
        is_active: formData.is_active
      };

      if (editingParty) {
        await electionService.updateParty(editingParty.id, submitData);
      } else {
        await electionService.createParty(submitData);
      }

      // Reset form and refresh
      resetForm();
      fetchParties();
    } catch (error) {
      console.error('Error saving party:', error);
      if (error.response?.data) {
        setErrors(error.response.data);
      } else {
        setErrors({ general: 'An error occurred while saving the party' });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (party) => {
    setEditingParty(party);
    setFormData({
      name: party.name,
      description: party.description || '',
      color: party.color || '#2563eb',
      is_active: party.is_active
    });
    setShowForm(true);
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this party? This action cannot be undone.')) {
      return;
    }

    try {
      await electionService.deleteParty(id);
      fetchParties();
    } catch (error) {
      console.error('Error deleting party:', error);
      alert('Error deleting party. It may be in use by candidates.');
    }
  };

  const resetForm = () => {
    setFormData({
      name: '',
      description: '',
      color: '#2563eb',
      is_active: true
    });
    setEditingParty(null);
    setShowForm(false);
    setErrors({});
  };

  const openCreateModal = () => {
    setEditingParty(null);
    setFormData({
      name: '',
      description: '',
      color: '#2563eb',
      is_active: true
    });
    setErrors({});
    setShowForm(true);
  };

  const handleModalHide = () => {
    if (!saving) {
      resetForm();
    }
  };

  const filterButtons = [
    { key: 'all', label: 'All Parties' },
    { key: 'active', label: 'Active' },
    { key: 'inactive', label: 'Inactive' }
  ];

  const getPartySortValue = (p, key) => {
    switch (key) {
      case 'name':
        return (p.name || '').toLowerCase();
      case 'description':
        return (p.description || '').toLowerCase();
      case 'status':
        return p.is_active ? 1 : 0;
      default:
        return '';
    }
  };

  const { sortedRows: sortedParties, sortConfig, handleSort } = useTableSort(
    parties,
    getPartySortValue
  );

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading parties..." />;
  }


  return (
    <Container>
      <div className="admin-elections-page admin-parties-page">
        <PageHeader
          title="Parties"
          subtitle="Create and maintain political parties used when candidates file or appear on ballots."
          icon={<Icon name="users" size={22} />}
          actions={
            <>
              <Link to="/admin" className="btn btn-secondary btn-sm">
                Back to Dashboard
              </Link>
              <button
                type="button"
                onClick={openCreateModal}
                className="btn btn-primary btn-sm"
              >
                <Icon name="plus" size={16} />
                Add Party
              </button>
            </>
          }
        />

        <nav className="admin-elections-subnav" aria-label="Election admin sections">
          <Link to="/admin/elections" className="admin-elections-subnav-tab">
            Elections
          </Link>
          <Link
            to="/admin/parties"
            className="admin-elections-subnav-tab active"
            aria-current="page"
          >
            Parties
          </Link>
          <Link to="/admin/positions" className="admin-elections-subnav-tab">
            Positions
          </Link>
        </nav>

        <Modal
          show={showForm}
          onHide={handleModalHide}
          title={editingParty ? 'Edit Party' : 'New Party'}
          size="lg"
          className="admin-elections-modal"
          container={typeof document !== 'undefined' ? document.body : undefined}
          backdrop={saving ? 'static' : true}
          keyboard={!saving}
          footer={(
            <div className="admin-elections-modal-footer">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={resetForm}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="submit"
                form="party-form-modal"
                className="btn btn-primary"
                disabled={saving}
              >
                {saving ? (
                  <>
                    <span className="btn-spinner" aria-hidden="true" />
                    {editingParty ? 'Updating...' : 'Creating...'}
                  </>
                ) : (
                  <>
                    <Icon name="check" size={16} />
                    {editingParty ? 'Update Party' : 'Create Party'}
                  </>
                )}
              </button>
            </div>
          )}
        >
          <form id="party-form-modal" onSubmit={handleSubmit} className="admin-elections-modal-form">
            <div className="admin-elections-modal-grid">
              <div className="admin-elections-modal-field">
                <label className="form-label" htmlFor="party-form-name">
                  Name <span className="admin-elections-modal-required" aria-hidden="true">*</span>
                </label>
                <input
                  id="party-form-name"
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleInputChange}
                  required
                  className={`form-control ${errors.name ? 'is-invalid' : ''}`}
                />
                {errors.name && (
                  <div className="admin-elections-modal-error">
                    {errors.name}
                  </div>
                )}
              </div>

              <div className="admin-elections-modal-field">
                <label className="form-label" htmlFor="party-form-color-hex">
                  Color
                </label>
                <div className="admin-party-color-picker-row">
                  <input
                    id="party-form-color-picker"
                    type="color"
                    name="color"
                    value={formData.color}
                    onChange={handleInputChange}
                    className="admin-party-color-native"
                    aria-label="Party color"
                  />
                  <input
                    id="party-form-color-hex"
                    type="text"
                    value={formData.color}
                    onChange={(e) => setFormData(prev => ({ ...prev, color: e.target.value }))}
                    className="form-control font-mono-tabular"
                    placeholder="#2563eb"
                    aria-label="Party color hex"
                  />
                </div>
              </div>

              <div className="admin-elections-modal-field admin-elections-modal-field--full">
                <label htmlFor="party-is-active" className="admin-elections-modal-checkbox">
                  <input
                    type="checkbox"
                    name="is_active"
                    checked={formData.is_active}
                    onChange={handleInputChange}
                    id="party-is-active"
                  />
                  <span>Active</span>
                </label>
              </div>

              <div className="admin-elections-modal-field admin-elections-modal-field--full">
                <label className="form-label" htmlFor="party-form-description">
                  Description
                </label>
                <textarea
                  id="party-form-description"
                  name="description"
                  value={formData.description}
                  onChange={handleInputChange}
                  rows="3"
                  className="form-control"
                />
              </div>
            </div>

            {errors.general && (
              <div className="admin-elections-modal-alert" role="alert">
                {errors.general}
              </div>
            )}
          </form>
        </Modal>

        {/* Filter Tabs */}
        <div className="admin-elections-toolbar">
          <div className="admin-elections-filters" role="group" aria-label="Filter parties">
            {filterButtons.map(btn => (
              <button
                key={btn.key}
                type="button"
                onClick={() => setFilter(btn.key)}
                aria-pressed={filter === btn.key}
                className={`admin-elections-filter-btn ${filter === btn.key ? 'active' : ''}`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>

        {/* Parties Table */}
        {parties.length > 0 ? (
          <div className="admin-elections-table-card">
            <div className="admin-elections-table-scroll">
              <table className="admin-elections-table">
                <thead>
                  <tr>
                    <SortableHeader label="NAME" sortKey="name" sortConfig={sortConfig} onSort={handleSort} />
                    <th>Color</th>
                    <SortableHeader label="DESCRIPTION" sortKey="description" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="STATUS" sortKey="status" sortConfig={sortConfig} onSort={handleSort} align="center" />
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedParties.map(party => (
                    <tr key={party.id}>
                      <td className="admin-table-cell-name">
                        {party.name}
                      </td>
                      <td>
                        <div className="admin-party-color-cell">
                          <span
                            className="admin-party-swatch"
                            style={{ backgroundColor: party.color || '#2563eb' }}
                            aria-hidden="true"
                          />
                          <span className="admin-party-hex font-mono-tabular">
                            {party.color || '#2563eb'}
                          </span>
                        </div>
                      </td>
                      <td className="admin-table-cell-desc">
                        {party.description || '—'}
                      </td>
                      <td className="admin-table-cell-center">
                        <span
                          className={`admin-election-status ${
                            party.is_active
                              ? 'admin-election-status--active'
                              : 'admin-election-status--inactive'
                          }`}
                        >
                          {party.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="admin-table-cell-right">
                        <div className="admin-table-actions">
                          <button
                            type="button"
                            onClick={() => handleEdit(party)}
                            className="btn btn-secondary btn-sm"
                            aria-label={`Edit ${party.name}`}
                          >
                            <Icon name="edit" size={14} />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(party.id)}
                            className="btn btn-destructive-soft btn-sm"
                            aria-label={`Delete ${party.name}`}
                          >
                            <Icon name="trash" size={14} />
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="admin-elections-empty">
            <div className="admin-elections-empty-icon" aria-hidden="true">
              <Icon name="users" size={28} />
            </div>
            <h2 className="admin-elections-empty-title">
              No parties yet
            </h2>
            <p className="admin-elections-empty-text">
              {filter !== 'all'
                ? `No ${filter} parties match this filter.`
                : 'Add a party to attach candidates and ballot branding.'}
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="btn btn-primary"
            >
              <Icon name="plus" size={16} />
              Add Party
            </button>
          </div>
        )}
      </div>
    </Container>
  );
};

export default PartyManagementPage;

