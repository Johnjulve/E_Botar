/**
 * ProgramManagementPage
 * Manage departments and courses (CRUD operations with CSV import/export)
 */

import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../../components/layout';
import { LoadingSpinner, Icon, PageHeader } from '../../../../components/common';
import { programService } from '../../../../services';
import { useTableSort } from '../../../../hooks/useTableSort';
import { SortableHeader } from '../../../../components/common/SortableHeader';
import '../../styles/admin-system.css';

const ProgramManagementPage = () => {
  const [programs, setPrograms] = useState([]);
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all'); // all, department, course
  const [showForm, setShowForm] = useState(false);
  const [editingProgram, setEditingProgram] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    code: '',
    program_type: 'department',
    description: '',
    department_code: null,
    is_active: true
  });
  const [importFile, setImportFile] = useState(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false); // prevent double-submit on form

  useEffect(() => {
    fetchPrograms();
    fetchDepartments();
  }, [filter]);

  const fetchPrograms = async () => {
    try {
      setLoading(true);
      const params = filter !== 'all' ? { program_type: filter } : {};
      const response = await programService.getAll(params);
      setPrograms(response.data || []);
    } catch (error) {
      console.error('Error fetching programs:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchDepartments = async () => {
    try {
      const response = await programService.getDepartments();
      setDepartments(response.data || []);
    } catch (error) {
      console.error('Error fetching departments:', error);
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
      // Ignore rapid repeat submissions
      return;
    }
    setErrors({});

    try {
      // Validate
      if (!formData.name.trim()) {
        setErrors({ name: 'Name is required' });
        return;
      }
      if (!formData.code.trim()) {
        setErrors({ code: 'Code is required' });
        return;
      }
      if (formData.program_type === 'course' && !formData.department_code) {
        setErrors({ department_code: 'Department is required for courses' });
        return;
      }

      setSaving(true);

      const submitData = {
        name: formData.name.trim(),
        code: formData.code.trim(),
        program_type: formData.program_type,
        description: formData.description.trim(),
        is_active: formData.is_active
      };

      if (formData.program_type === 'course' && formData.department_code) {
        submitData.department_code = formData.department_code;
      }

      if (editingProgram) {
        await programService.update(editingProgram.id, submitData);
      } else {
        await programService.create(submitData);
      }

      // Reset form and refresh
      resetForm();
      fetchPrograms();
      fetchDepartments();
    } catch (error) {
      console.error('Error saving program:', error);
      if (error.response?.data) {
        setErrors(error.response.data);
      } else {
        setErrors({ general: 'An error occurred while saving the program' });
      }
    } finally {
      setSaving(false);
    }
  };

  const handleEdit = (program) => {
    setEditingProgram(program);
    setFormData({
      name: program.name,
      code: program.code,
      program_type: program.program_type,
      description: program.description || '',
      department_code: program.department || null, // department is now a code string
      is_active: program.is_active
    });
    setShowForm(true);
  };

  const handleDelete = async (id) => {
    if (!window.confirm('Are you sure you want to delete this program? This action cannot be undone.')) {
      return;
    }

    try {
      await programService.delete(id);
      fetchPrograms();
      fetchDepartments();
    } catch (error) {
      console.error('Error deleting program:', error);
      alert('Error deleting program. It may be in use by other records.');
    }
  };

  const resetForm = () => {
    setFormData({
      name: '',
      code: '',
      program_type: 'department',
      description: '',
      department_code: null,
      is_active: true
    });
    setEditingProgram(null);
    setShowForm(false);
    setErrors({});
  };

  const handleImport = async () => {
    if (!importFile) {
      alert('Please select a CSV file');
      return;
    }

    setImportLoading(true);
    setImportResult(null);

    try {
      // Step 1: preview validation before writing any data
      const previewResponse = await programService.importCSV(importFile, { previewOnly: true });
      const previewData = previewResponse.data || {};
      const previewErrors = previewData.errors || [];
      const summary = previewData.summary || {};

      if (previewErrors.length > 0) {
        setImportResult({
          ...previewData,
          message: previewData.message || `Validation failed with ${previewErrors.length} error(s).`
        });
        return;
      }

      const createdCount = summary.created_count ?? previewData.created?.length ?? 0;
      const updatedCount = summary.updated_count ?? previewData.updated?.length ?? 0;
      const proceed = window.confirm(
        `Validation passed.\n\nReady to import ${createdCount} new and ${updatedCount} existing program(s).\n\nProceed with import?`
      );

      if (!proceed) {
        setImportResult({
          ...previewData,
          message: 'Import cancelled by user after successful validation.'
        });
        return;
      }

      // Step 2: apply import only after user confirmation
      const response = await programService.importCSV(importFile, { previewOnly: false });
      setImportResult(response.data);
      setImportFile(null);
      document.getElementById('csv-file-input').value = '';
      fetchPrograms();
      fetchDepartments();
    } catch (error) {
      console.error('Error importing CSV:', error);
      setImportResult({
        message: 'Error importing CSV file',
        errors: error.response?.data?.errors || [{ error: error.message }]
      });
    } finally {
      setImportLoading(false);
    }
  };

  const handleExport = async (programType = null) => {
    try {
      console.log('Starting CSV export...', { programType });
      const response = await programService.exportCSV(programType);
      console.log('CSV export response:', response);
      
      // Check if response is a blob
      let blob;
      if (response.data instanceof Blob) {
        blob = response.data;
      } else {
        // Convert to blob if it's not already
        blob = new Blob([response.data], { type: 'text/csv;charset=utf-8;' });
      }
      
      // Create download link
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `programs_export${programType ? `_${programType}` : ''}.csv`;
      document.body.appendChild(a);
      a.click();
      
      // Cleanup
      setTimeout(() => {
        window.URL.revokeObjectURL(url);
        document.body.removeChild(a);
      }, 100);
      
      console.log('CSV export successful');
    } catch (error) {
      console.error('Error exporting CSV - Full error object:', error);
      console.error('Error response:', error.response);
      console.error('Error message:', error.message);
      
      let errorMessage = 'Unknown error occurred';
      
      // Handle different error types
      if (error.response) {
        console.log('Error response status:', error.response.status);
        console.log('Error response data type:', typeof error.response.data);
        console.log('Error response data:', error.response.data);
        
        // If it's a blob error response, try to read it
        if (error.response.data instanceof Blob) {
          try {
            const text = await error.response.data.text();
            console.log('Blob error text:', text);
            try {
              const errorData = JSON.parse(text);
              errorMessage = errorData.detail || errorData.message || errorData.error || text;
            } catch {
              errorMessage = text || `HTTP ${error.response.status}: ${error.response.statusText}`;
            }
          } catch (blobError) {
            console.error('Error reading blob:', blobError);
            errorMessage = `HTTP ${error.response.status}: ${error.response.statusText}`;
          }
        } else if (typeof error.response.data === 'string') {
          errorMessage = error.response.data;
        } else if (error.response.data) {
          errorMessage = error.response.data.detail || 
                        error.response.data.message || 
                        error.response.data.error ||
                        (typeof error.response.data === 'object' ? JSON.stringify(error.response.data) : String(error.response.data));
        } else {
          errorMessage = `HTTP ${error.response.status}: ${error.response.statusText || 'Unknown status'}`;
        }
      } else if (error.message) {
        errorMessage = error.message;
      } else if (typeof error === 'string') {
        errorMessage = error;
      }
      
      console.error('Final error message:', errorMessage);
      alert(`Error exporting CSV file: ${errorMessage}`);
    }
  };

  const filterButtons = [
    { key: 'all', label: 'All Programs', icon: 'building' },
    { key: 'department', label: 'Colleges', icon: 'building' },
    { key: 'course', label: 'Courses', icon: 'book' }
  ];

  // Friendly labels for program types
  const typeLabels = {
    department: 'College',
    course: 'Course'
  };

  const getProgramSortValue = (p, key) => {
    switch (key) {
      case 'name':
        return (p.name || '').toLowerCase();
      case 'code':
        return (p.code || '').toLowerCase();
      case 'type':
        return (p.program_type || '').toLowerCase();
      case 'colleges':
        return (p.department?.name || p.department?.code || '').toLowerCase();
      case 'status':
        return p.is_active ? 1 : 0;
      default:
        return '';
    }
  };

  const { sortedRows: sortedPrograms, sortConfig, handleSort } = useTableSort(
    programs,
    getProgramSortValue
  );

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading programs..." />;
  }


  return (
    <Container>
      <div className="admin-system-page admin-programs-page">
        <PageHeader
          title="Program Management"
          subtitle="Manage colleges, departments, and academic courses."
          icon={<Icon name="building" size={22} />}
          actions={
            <div className="admin-system-header-actions">
              <Link to="/admin" className="btn btn-secondary btn-sm">
                Back to Dashboard
              </Link>
              <button
                type="button"
                onClick={() => handleExport(filter !== 'all' ? filter : null)}
                className="btn btn-secondary btn-sm"
              >
                <Icon name="download" size={15} />
                <span>Export CSV</span>
              </button>
              <button
                type="button"
                onClick={() => setShowForm(!showForm)}
                className="btn btn-primary btn-sm"
              >
                <Icon name={showForm ? 'x' : 'plus'} size={15} />
                <span>{showForm ? 'Cancel' : 'Add Program'}</span>
              </button>
            </div>
          }
        />

        {/* Import Section */}
        <section className="admin-system-card" aria-labelledby="programs-import-heading">
          <h2 id="programs-import-heading" className="admin-system-card-title">
            <span className="admin-system-card-icon" aria-hidden="true">
              <Icon name="upload" size={16} />
            </span>
            <span>Import from CSV</span>
          </h2>
          <div className="admin-programs-import-controls">
            <input
              id="csv-file-input"
              type="file"
              accept=".csv"
              aria-label="Choose CSV file to import programs"
              onChange={(e) => setImportFile(e.target.files[0])}
              className="form-control form-control-sm admin-programs-file-input"
            />
            <button
              type="button"
              onClick={handleImport}
              disabled={!importFile || importLoading}
              className="btn btn-primary btn-sm"
            >
              <Icon name="upload" size={15} />
              <span>{importLoading ? 'Importing...' : 'Import CSV'}</span>
            </button>
            {importFile && (
              <span className="admin-programs-file-selected">
                Selected: {importFile.name}
              </span>
            )}
          </div>
          {importResult && (
            <div
              className={`admin-programs-import-result ${
                importResult.errors?.length > 0
                  ? 'admin-programs-import-result--error'
                  : 'admin-programs-import-result--success'
              }`}
              role="status"
            >
              <div className="admin-programs-import-result-title">
                {importResult.message}
              </div>
              {importResult.created && importResult.created.length > 0 && (
                <div className="admin-programs-import-list">
                  <strong>Created (<span className="font-mono-tabular">{importResult.created.length}</span>):</strong>
                  <ul>
                    {importResult.created.map((item, idx) => (
                      <li key={idx}>{item.name} ({item.code})</li>
                    ))}
                  </ul>
                </div>
              )}
              {importResult.updated && importResult.updated.length > 0 && (
                <div className="admin-programs-import-list">
                  <strong>Updated (<span className="font-mono-tabular">{importResult.updated.length}</span>):</strong>
                  <ul>
                    {importResult.updated.map((item, idx) => (
                      <li key={idx}>{item.name} ({item.code})</li>
                    ))}
                  </ul>
                </div>
              )}
              {/* Fallback for old format */}
              {importResult.imported && importResult.imported.length > 0 &&
               !importResult.created && !importResult.updated && (
                <div className="admin-programs-import-list">
                  <strong>Imported (<span className="font-mono-tabular">{importResult.imported.length}</span>):</strong>
                  <ul>
                    {importResult.imported.map((item, idx) => (
                      <li key={idx}>{item.name} ({item.code})</li>
                    ))}
                  </ul>
                </div>
              )}
              {importResult.errors && importResult.errors.length > 0 && (
                <div className="admin-programs-import-list">
                  <strong>Errors (<span className="font-mono-tabular">{importResult.errors.length}</span>):</strong>
                  <ul>
                    {importResult.errors.map((err, idx) => (
                      <li key={idx}>Row {err.row}: {err.error}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
          <div className="admin-programs-import-help">
            <strong>CSV Format:</strong> name, code, program_type, department_code<br />
            <strong>Note:</strong> program_type must be &quot;department&quot; or &quot;course&quot;.<br />
            For <em>course</em> rows, provide a valid <code>department_code</code> that matches an existing department&apos;s code (e.g. <code>CCIS</code>).<br />
            <strong>Note:</strong> CSV files must use <code>department_code</code> column to link courses to departments.<br />
            <strong>Import Behavior:</strong> Existing programs (matching code and program_type) will be updated/overwritten.
          </div>
        </section>

        {/* Form */}
        {showForm && (
          <section className="admin-system-card" aria-labelledby="programs-form-heading">
            <h2 id="programs-form-heading" className="admin-system-card-title">
              {editingProgram ? 'Edit Program' : 'Add New Program'}
            </h2>
            <form onSubmit={handleSubmit} className="d-flex flex-column gap-3">
              <div className="admin-system-form-grid">
                <div className="admin-system-form-field">
                  <label htmlFor="program-name" className="admin-system-form-label">
                    Name *
                  </label>
                  <input
                    id="program-name"
                    type="text"
                    name="name"
                    value={formData.name}
                    onChange={handleInputChange}
                    required
                    className={`form-control ${errors.name ? 'is-invalid' : ''}`}
                  />
                  {errors.name && (
                    <div className="admin-system-field-error">
                      {errors.name}
                    </div>
                  )}
                </div>

                <div className="admin-system-form-field">
                  <label htmlFor="program-code" className="admin-system-form-label">
                    Code *
                  </label>
                  <input
                    id="program-code"
                    type="text"
                    name="code"
                    value={formData.code}
                    onChange={handleInputChange}
                    required
                    className={`form-control font-mono-tabular ${errors.code ? 'is-invalid' : ''}`}
                  />
                  {errors.code && (
                    <div className="admin-system-field-error">
                      {errors.code}
                    </div>
                  )}
                </div>

                <div className="admin-system-form-field">
                  <label htmlFor="program-type" className="admin-system-form-label">
                    Program Type *
                  </label>
                  <select
                    id="program-type"
                    name="program_type"
                    value={formData.program_type}
                    onChange={handleInputChange}
                    required
                    className="form-select"
                  >
                    <option value="department">College</option>
                    <option value="course">Course</option>
                  </select>
                </div>

                {formData.program_type === 'course' && (
                  <div className="admin-system-form-field">
                    <label htmlFor="program-department" className="admin-system-form-label">
                      Department *
                    </label>
                    <select
                      id="program-department"
                      name="department_code"
                      value={formData.department_code || ''}
                      onChange={handleInputChange}
                      required
                      className={`form-select ${errors.department_code ? 'is-invalid' : ''}`}
                    >
                      <option value="">Select Department</option>
                      {departments.map(dept => (
                        <option key={dept.code} value={dept.code}>
                          {dept.name} ({dept.code})
                        </option>
                      ))}
                    </select>
                    {errors.department_code && (
                      <div className="admin-system-field-error">
                        {errors.department_code}
                      </div>
                    )}
                  </div>
                )}

                <div className="admin-system-form-field admin-system-form-field--full">
                  <label htmlFor="program-description" className="admin-system-form-label">
                    Description
                  </label>
                  <textarea
                    id="program-description"
                    name="description"
                    value={formData.description}
                    onChange={handleInputChange}
                    rows="3"
                    className="form-control"
                  />
                </div>

                <div className="admin-system-form-field admin-system-form-field--full">
                  <div className="form-check">
                    <input
                      type="checkbox"
                      name="is_active"
                      checked={formData.is_active}
                      onChange={handleInputChange}
                      id="is_active"
                      className="form-check-input"
                    />
                    <label htmlFor="is_active" className="form-check-label">
                      Active
                    </label>
                  </div>
                </div>
              </div>

              {errors.general && (
                <div className="admin-system-error-box" role="alert">
                  <span>{errors.general}</span>
                </div>
              )}

              <div className="admin-system-form-actions">
                <button
                  type="button"
                  onClick={resetForm}
                  className="btn btn-secondary btn-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={saving}
                >
                  <Icon name="check" size={15} />
                  <span>{saving ? (editingProgram ? 'Updating...' : 'Creating...') : (editingProgram ? 'Update' : 'Create')}</span>
                </button>
              </div>
            </form>
          </section>
        )}

        {/* Filter Tabs */}
        <div className="admin-system-tabs" role="group" aria-label="Filter programs">
          {filterButtons.map(btn => (
            <button
              key={btn.key}
              type="button"
              onClick={() => setFilter(btn.key)}
              className={`admin-system-tab-btn ${filter === btn.key ? 'is-active' : ''}`}
              aria-pressed={filter === btn.key}
            >
              <Icon name={btn.icon} size={15} />
              <span>{btn.label}</span>
            </button>
          ))}
        </div>

        {/* Programs Table */}
        {programs.length > 0 ? (
          <div className="admin-system-table-card">
            <div className="admin-system-table-scroll">
              <table className="admin-system-table">
                <thead>
                  <tr>
                    <SortableHeader label="NAME" sortKey="name" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="CODE" sortKey="code" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="TYPE" sortKey="type" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="COLLEGES" sortKey="colleges" sortConfig={sortConfig} onSort={handleSort} />
                    <SortableHeader label="STATUS" sortKey="status" sortConfig={sortConfig} onSort={handleSort} align="center" />
                    <th className="admin-system-col-actions">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedPrograms.map(program => (
                    <tr key={program.id}>
                      <td className="admin-system-cell-name">
                        {program.name}
                      </td>
                      <td className="admin-system-cell-code font-mono-tabular">
                        {program.code}
                      </td>
                      <td>
                        <span className={`admin-system-badge ${
                          program.program_type === 'department' ? 'admin-system-badge--department' : 'admin-system-badge--course'
                        }`}>
                          {typeLabels[program.program_type] || program.program_type}
                        </span>
                      </td>
                      <td className="admin-system-cell-code">
                        {program.department_name || '-'}
                      </td>
                      <td className="admin-system-cell-center">
                        <span className={`admin-system-badge ${
                          program.is_active ? 'admin-system-badge--success' : 'admin-system-badge--neutral'
                        }`}>
                          {program.is_active ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="admin-system-col-actions">
                        <div className="admin-system-row-actions">
                          <button
                            type="button"
                            onClick={() => handleEdit(program)}
                            className="btn btn-secondary btn-sm admin-system-icon-btn"
                            title="Edit Program"
                            aria-label={`Edit ${program.name}`}
                          >
                            <Icon name="edit" size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(program.id)}
                            className="btn btn-destructive-soft btn-sm admin-system-icon-btn"
                            title="Delete Program"
                            aria-label={`Delete ${program.name}`}
                          >
                            <Icon name="trash" size={14} />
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
          <div className="admin-system-empty">
            <div className="admin-system-empty-icon" aria-hidden="true">
              <Icon name="building" size={28} />
            </div>
            <h2 className="admin-system-empty-title">
              No Programs Found
            </h2>
            <p className="admin-system-empty-text">
              {filter !== 'all' ? `No ${filter}s found.` : 'Get started by adding your first program.'}
            </p>
            <button
              type="button"
              onClick={() => setShowForm(true)}
              className="btn btn-primary btn-sm"
            >
              <Icon name="plus" size={15} />
              <span>Add Program</span>
            </button>
          </div>
        )}
      </div>
    </Container>
  );
};

export default ProgramManagementPage;

