/**
 * PositionManagementPage
 * Manage election positions (CRUD operations with reordering)
 */

import React, { useState, useEffect } from 'react';
import { Container } from '../../../../components/layout';
import { Link } from 'react-router-dom';
import { LoadingSpinner, Modal, Icon, PageHeader } from '../../../../components/common';
import { electionService } from '../../../../services';
import '../../styles/admin-elections.css';

const PositionManagementPage = () => {
  const [positions, setPositions] = useState([]);
  const [allPositions, setAllPositions] = useState([]); // Store all positions for reordering
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all'); // all, active, inactive
  const [showForm, setShowForm] = useState(false);
  const [editingPosition, setEditingPosition] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    max_candidates: 1,
    is_active: true
  });
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchPositions();
  }, [filter]);

  const fetchPositions = async () => {
    try {
      setLoading(true);
      const response = await electionService.getAllPositions();
      let fetchedPositions = response.data || [];
      
      // Sort by display_order
      fetchedPositions.sort((a, b) => (a.display_order || 1) - (b.display_order || 1));
      
      // Store all positions for reordering logic
      setAllPositions(fetchedPositions);
      
      // Apply filter
      let filteredPositions = fetchedPositions;
      if (filter === 'active') {
        filteredPositions = fetchedPositions.filter(p => p.is_active);
      } else if (filter === 'inactive') {
        filteredPositions = fetchedPositions.filter(p => !p.is_active);
      }
      
      setPositions(filteredPositions);
    } catch (error) {
      console.error('Error fetching positions:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleInputChange = (e) => {
    const { name, value, type, checked } = e.target;
    setFormData(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? checked : (type === 'number' ? parseInt(value) || 0 : value)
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

      // Auto-calculate display_order for new positions
      let displayOrder = 1;
      if (!editingPosition) {
        // For new positions, set to max + 1 or 1 if no positions exist
        const allPositions = await electionService.getAllPositions();
        const positionsList = allPositions.data || [];
        if (positionsList.length > 0) {
          // Use 1 as default for positions with null/0/undefined display_order
          const maxOrder = Math.max(...positionsList.map(p => p.display_order || 1));
          displayOrder = maxOrder + 1;
        } else {
          displayOrder = 1;
        }
      } else {
        // For editing, keep the existing display_order
        displayOrder = editingPosition.display_order || 1;
      }

      const submitData = {
        name: formData.name.trim(),
        description: formData.description.trim(),
        display_order: displayOrder,
        max_candidates: formData.max_candidates || 1,
        is_active: formData.is_active
      };

      if (editingPosition) {
        await electionService.updatePosition(editingPosition.id, submitData);
      } else {
        await electionService.createPosition(submitData);
      }

      // Reset form and refresh
      resetForm();
      fetchPositions();
    } catch (error) {
      console.error('Error saving position:', error);
      if (error.response?.data) {
        setErrors(error.response.data);
      } else {
        setErrors({ general: 'An error occurred while saving the position' });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (position) => {
    setEditingPosition(position);
    setFormData({
      name: position.name,
      description: position.description || '',
      max_candidates: position.max_candidates || 1,
      is_active: position.is_active
    });
    setShowForm(true);
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this position? This action cannot be undone. Positions used in elections cannot be deleted.')) {
      return;
    }

    try {
      await electionService.deletePosition(id);
      fetchPositions();
    } catch (error) {
      console.error('Error deleting position:', error);
      alert('Error deleting position. It may be in use by elections.');
    }
  };

  const canMoveUp = (position) => {
    // Use the position's index in the globally sorted list to determine if it can move up
    const index = allPositions.findIndex(p => p.id === position.id);
    return index > 0;
  };

  const canMoveDown = (position) => {
    // Use the position's index in the globally sorted list to determine if it can move down
    const index = allPositions.findIndex(p => p.id === position.id);
    return index !== -1 && index < allPositions.length - 1;
  };

  const handleMoveUp = async (position) => {
    if (!canMoveUp(position)) return;
    
    try {
      // Find current index and the position directly above in the sorted list
      const currentIndex = allPositions.findIndex(p => p.id === position.id);
      if (currentIndex <= 0) {
        return;
      }
      const positionAbove = allPositions[currentIndex - 1];
      
      // Swap display_order values
      await Promise.all([
        electionService.updatePosition(position.id, {
          ...position,
          display_order: positionAbove.display_order
        }),
        electionService.updatePosition(positionAbove.id, {
          ...positionAbove,
          display_order: position.display_order
        })
      ]);
      
      fetchPositions();
    } catch (error) {
      console.error('Error moving position up:', error);
      alert('Error moving position. Please try again.');
    }
  };

  const handleMoveDown = async (position) => {
    if (!canMoveDown(position)) return;
    
    try {
      // Find current index and the position directly below in the sorted list
      const currentIndex = allPositions.findIndex(p => p.id === position.id);
      if (currentIndex === -1 || currentIndex >= allPositions.length - 1) {
        return;
      }
      const positionBelow = allPositions[currentIndex + 1];
      
      // Swap display_order values
      await Promise.all([
        electionService.updatePosition(position.id, {
          ...position,
          display_order: positionBelow.display_order
        }),
        electionService.updatePosition(positionBelow.id, {
          ...positionBelow,
          display_order: position.display_order
        })
      ]);
      
      fetchPositions();
    } catch (error) {
      console.error('Error moving position down:', error);
      alert('Error moving position. Please try again.');
    }
  };

  const resetForm = () => {
    setFormData({
      name: '',
      description: '',
      max_candidates: 1,
      is_active: true
    });
    setEditingPosition(null);
    setShowForm(false);
    setErrors({});
  };

  const openCreateModal = () => {
    setEditingPosition(null);
    setFormData({
      name: '',
      description: '',
      max_candidates: 1,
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

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading positions..." />;
  }

  const filterButtons = [
    { key: 'all', label: 'All Positions' },
    { key: 'active', label: 'Active' },
    { key: 'inactive', label: 'Inactive' }
  ];

  return (
    <Container>
      <div className="admin-elections-page admin-positions-page">
        <PageHeader
          title="Positions"
          subtitle="Define offices that appear on ballots and set how many candidates can run per seat."
          icon={<Icon name="briefcase" size={22} />}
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
                Add Position
              </button>
            </>
          }
        />

        <nav className="admin-elections-subnav" aria-label="Election admin sections">
          <Link to="/admin/elections" className="admin-elections-subnav-tab">
            Elections
          </Link>
          <Link to="/admin/parties" className="admin-elections-subnav-tab">
            Parties
          </Link>
          <Link
            to="/admin/positions"
            className="admin-elections-subnav-tab active"
            aria-current="page"
          >
            Positions
          </Link>
        </nav>

        <Modal
          show={showForm}
          onHide={handleModalHide}
          title={editingPosition ? 'Edit Position' : 'New Position'}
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
                form="position-form-modal"
                className="btn btn-primary"
                disabled={saving}
              >
                {saving ? (
                  <>
                    <span className="btn-spinner" aria-hidden="true" />
                    {editingPosition ? 'Updating...' : 'Creating...'}
                  </>
                ) : (
                  <>
                    <Icon name="check" size={16} />
                    {editingPosition ? 'Update Position' : 'Create Position'}
                  </>
                )}
              </button>
            </div>
          )}
        >
          <form id="position-form-modal" onSubmit={handleSubmit} className="admin-elections-modal-form">
            <div className="admin-elections-modal-grid">
              <div className="admin-elections-modal-field">
                <label className="form-label" htmlFor="position-form-name">
                  Name <span className="admin-elections-modal-required" aria-hidden="true">*</span>
                </label>
                <input
                  id="position-form-name"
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
                <label className="form-label" htmlFor="position-max-candidates">
                  Max Candidates
                </label>
                <input
                  id="position-max-candidates"
                  type="number"
                  name="max_candidates"
                  value={formData.max_candidates}
                  onChange={handleInputChange}
                  min="1"
                  className="form-control font-mono-tabular"
                />
              </div>

              <div className="admin-elections-modal-field admin-elections-modal-field--full">
                <label htmlFor="position-is-active" className="admin-elections-modal-checkbox">
                  <input
                    type="checkbox"
                    name="is_active"
                    checked={formData.is_active}
                    onChange={handleInputChange}
                    id="position-is-active"
                  />
                  <span>Active</span>
                </label>
              </div>

              <div className="admin-elections-modal-field admin-elections-modal-field--full">
                <label className="form-label" htmlFor="position-form-description">
                  Description
                </label>
                <textarea
                  id="position-form-description"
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
          <div className="admin-elections-filters" role="group" aria-label="Filter positions">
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

        {/* Positions Table */}
        {positions.length > 0 ? (
          <div className="admin-elections-table-card">
            <div className="admin-elections-table-scroll">
              <table className="admin-elections-table">
                <thead>
                  <tr>
                    <th className="text-center">Order</th>
                    <th>Name</th>
                    <th className="text-center">Max Candidates</th>
                    <th>Description</th>
                    <th className="text-center">Status</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {positions.map((position, index) => (
                    <tr key={position.id}>
                      <td className="admin-table-cell-order font-mono-tabular">
                        {index + 1}
                      </td>
                      <td className="admin-table-cell-name">
                        {position.name}
                      </td>
                      <td className="admin-table-cell-center admin-table-cell-num font-mono-tabular">
                        {position.max_candidates || 1}
                      </td>
                      <td className="admin-table-cell-desc">
                        {position.description || '—'}
                      </td>
                      <td className="admin-table-cell-center">
                        <span
                          className={`admin-election-status ${
                            position.is_active
                              ? 'admin-election-status--active'
                              : 'admin-election-status--inactive'
                          }`}
                        >
                          {position.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="admin-table-cell-right">
                        <div className="admin-table-actions">
                          <button
                            type="button"
                            onClick={() => handleMoveUp(position)}
                            className="btn btn-secondary btn-sm admin-table-icon-btn"
                            disabled={!canMoveUp(position)}
                            title="Move Up"
                            aria-label="Move position up"
                          >
                            <Icon name="arrowUp" size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveDown(position)}
                            className="btn btn-secondary btn-sm admin-table-icon-btn"
                            disabled={!canMoveDown(position)}
                            title="Move Down"
                            aria-label="Move position down"
                          >
                            <Icon name="arrowDown" size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleEdit(position)}
                            className="btn btn-secondary btn-sm"
                            aria-label={`Edit ${position.name}`}
                          >
                            <Icon name="edit" size={14} />
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(position.id)}
                            className="btn btn-destructive-soft btn-sm"
                            aria-label={`Delete ${position.name}`}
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
              <Icon name="briefcase" size={28} />
            </div>
            <h2 className="admin-elections-empty-title">
              No positions yet
            </h2>
            <p className="admin-elections-empty-text">
              {filter !== 'all'
                ? `No ${filter} positions match this filter.`
                : 'Add positions before building elections and ballots.'}
            </p>
            <button
              type="button"
              onClick={openCreateModal}
              className="btn btn-primary"
            >
              <Icon name="plus" size={16} />
              Add Position
            </button>
          </div>
        )}
      </div>
    </Container>
  );
};

export default PositionManagementPage;

