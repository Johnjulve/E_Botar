/**
 * MyVotesPage
 * Display user's voting history and receipts
 */

import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Container } from '../../../components/layout';
import { LoadingSpinner, PageHeader } from '../../../components/common';
import { votingService } from '../../../services';
import { formatDate } from '../../../utils/formatters';
import { copyToClipboard } from '../../../utils/helpers';
import '../voting.css';

const MyVotesPage = () => {
  const [receipts, setReceipts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState(null);
  const [showVotesModal, setShowVotesModal] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState(null);
  const [receiptCodeInput, setReceiptCodeInput] = useState('');
  const [votes, setVotes] = useState([]);
  const [verifying, setVerifying] = useState(false);
  const [verifyError, setVerifyError] = useState('');

  useEffect(() => {
    fetchMyReceipts();
  }, []);

  const fetchMyReceipts = async () => {
    try {
      setLoading(true);
      const response = await votingService.getMyReceipts();
      setReceipts(response.data || []);
    } catch (error) {
      console.error('Error fetching receipts:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleCopyReceipt = async (receiptCode, receiptId) => {
    const success = await copyToClipboard(receiptCode);
    if (success) {
      setCopiedId(receiptId);
      setTimeout(() => setCopiedId(null), 2000);
    }
  };

  const handleViewVotes = (receipt) => {
    setSelectedReceipt(receipt);
    setReceiptCodeInput('');
    setVotes([]);
    setVerifyError('');
    setShowVotesModal(true);
  };

  const handleVerifyAndShowVotes = async () => {
    if (!receiptCodeInput.trim()) {
      setVerifyError('Please enter your receipt code');
      return;
    }

    try {
      setVerifying(true);
      setVerifyError('');
      
      const response = await votingService.getVotesByReceipt(receiptCodeInput);
      
      if (response.data.valid && response.data.votes) {
        setVotes(response.data.votes);
      } else {
        setVerifyError('Invalid receipt code or no votes found');
      }
    } catch (error) {
      console.error('Error verifying receipt:', error);
      setVerifyError(error.response?.data?.detail || 'Invalid receipt code');
    } finally {
      setVerifying(false);
    }
  };

  const handleCloseModal = () => {
    setShowVotesModal(false);
    setSelectedReceipt(null);
    setReceiptCodeInput('');
    setVotes([]);
    setVerifyError('');
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Loading your votes..." />;
  }

  return (
    <div className="my-votes-page">
      <Container>
        {/* Page Header */}
        <PageHeader
          title="My Voting History"
          subtitle="View your voting receipts and verify your participation"
          icon={
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10"/>
              <polyline points="12 6 12 12 16 14"/>
            </svg>
          }
          actions={
            <Link to="/verify-receipt" className="btn btn-secondary btn-sm">
              Verify a Receipt
            </Link>
          }
        />

        {/* Statistics Summary */}
        {receipts.length > 0 && (
          <div className="voting-stats">
            <div className="voting-stat-card">
              <div className="voting-stat-icon total">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M9 11l3 3L22 4"/>
                  <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
                </svg>
              </div>
              <div className="voting-stat-content">
                <div className="voting-stat-value font-mono-tabular">{receipts.length}</div>
                <div className="voting-stat-label">Total Votes Cast</div>
              </div>
            </div>
            <div className="voting-stat-card">
              <div className="voting-stat-icon recent">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                  <line x1="16" y1="2" x2="16" y2="6"/>
                  <line x1="8" y1="2" x2="8" y2="6"/>
                  <line x1="3" y1="10" x2="21" y2="10"/>
                </svg>
              </div>
              <div className="voting-stat-content">
                <div className="voting-stat-value font-mono-tabular">
                  {receipts.length > 0 ? new Date(receipts[0].created_at).getFullYear() : '-'}
                </div>
                <div className="voting-stat-label">Latest Election</div>
              </div>
            </div>
          </div>
        )}

        {/* Receipts Grid */}
        {receipts.length > 0 ? (
          <div className="receipts-grid">
            {receipts.map((receipt) => (
              <div key={receipt.id} className="receipt-card">
                {/* Receipt Header */}
                <div className="receipt-header">
                  <h2 className="receipt-election-title">
                    {receipt.election?.title || 'Election'}
                  </h2>
                  <div className="voted-badge">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                      <polyline points="22 4 12 14.01 9 11.01"/>
                    </svg>
                    <span>Voted</span>
                  </div>
                </div>

                {/* Vote Date */}
                <div className="receipt-date-row">
                  <div className="receipt-date-icon">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="10"/>
                      <polyline points="12 6 12 12 16 14"/>
                    </svg>
                  </div>
                  <div className="receipt-info-item">
                    <div className="receipt-info-label">Voted On</div>
                    <div className="receipt-info-value font-mono-tabular">
                      {formatDate(receipt.created_at, 'datetime')}
                    </div>
                  </div>
                </div>

                {/* Receipt Code */}
                <div className="receipt-code-section">
                  <div className="receipt-code-label">Receipt Code</div>
                  <div className="receipt-code-display">
                    <div className="receipt-code-text font-mono-tabular">
                      {receipt.masked_receipt_code || '—'}
                    </div>
                    <button
                      type="button"
                      className="copy-code-btn"
                      onClick={() => handleCopyReceipt(receipt.masked_receipt_code, receipt.id)}
                      title="Copy masked receipt code"
                      aria-label="Copy masked receipt code"
                      disabled={!receipt.masked_receipt_code}
                    >
                      {copiedId === receipt.id ? (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="20 6 9 17 4 12"/>
                        </svg>
                      ) : (
                        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2"/>
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
                        </svg>
                      )}
                    </button>
                  </div>
                </div>

                {/* Actions */}
                <div className="receipt-actions">
                  <button
                    type="button"
                    onClick={() => handleViewVotes(receipt)}
                    className="btn btn-primary btn-sm"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                      <circle cx="8.5" cy="7" r="4"/>
                      <polyline points="17 11 19 13 23 9"/>
                    </svg>
                    <span>View My Votes</span>
                  </button>
                  <Link
                    to="/verify-receipt"
                    className="btn btn-secondary btn-sm"
                  >
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"/>
                      <polyline points="22 4 12 14.01 9 11.01"/>
                    </svg>
                    <span>Verify</span>
                  </Link>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="voting-empty-state">
            <div className="voting-empty-icon">
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M22 12h-4l-3 9L9 3l-3 9H2"/>
              </svg>
            </div>
            <h2 className="voting-empty-title">No Voting History</h2>
            <p className="voting-empty-message">
              You haven't cast any votes yet. Participate in an active election to see your voting history here.
            </p>
            <Link to="/elections" className="btn btn-primary">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2"/>
                <line x1="16" y1="2" x2="16" y2="6"/>
                <line x1="8" y1="2" x2="8" y2="6"/>
                <line x1="3" y1="10" x2="21" y2="10"/>
              </svg>
              <span>View Elections</span>
            </Link>
          </div>
        )}

        {/* View Votes Modal */}
        {showVotesModal && (
          <div className="votes-modal-overlay" onClick={handleCloseModal}>
            <div
              className="votes-modal-content"
              role="dialog"
              aria-modal="true"
              aria-labelledby="votes-modal-title"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="votes-modal-header">
                <h2 id="votes-modal-title" className="votes-modal-title">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/>
                    <circle cx="8.5" cy="7" r="4"/>
                    <polyline points="17 11 19 13 23 9"/>
                  </svg>
                  View My Votes
                </h2>
                <button
                  type="button"
                  className="votes-modal-close"
                  onClick={handleCloseModal}
                  aria-label="Close modal"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <line x1="18" y1="6" x2="6" y2="18"/>
                    <line x1="6" y1="6" x2="18" y2="18"/>
                  </svg>
                </button>
              </div>

              <div className="votes-modal-body">
                {votes.length === 0 ? (
                  <>
                    <div className="votes-modal-election-info">
                      <h3>{selectedReceipt?.election?.title}</h3>
                      <p>To view your votes, please enter your receipt code for verification.</p>
                    </div>

                    <div className="votes-modal-receipt-input">
                      <label htmlFor="receipt-code-input">Receipt Code</label>
                      <input
                        id="receipt-code-input"
                        type="text"
                        className="font-mono-tabular"
                        placeholder="Enter your receipt code"
                        value={receiptCodeInput}
                        onChange={(e) => setReceiptCodeInput(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !verifying) {
                            handleVerifyAndShowVotes();
                          }
                        }}
                      />
                      {verifyError && (
                        <div className="votes-modal-error" role="alert">
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                            <circle cx="12" cy="12" r="10"/>
                            <line x1="12" y1="8" x2="12" y2="12"/>
                            <line x1="12" y1="16" x2="12.01" y2="16"/>
                          </svg>
                          <span>{verifyError}</span>
                        </div>
                      )}
                    </div>

                    <div className="votes-modal-actions">
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={handleCloseModal}
                        disabled={verifying}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={handleVerifyAndShowVotes}
                        disabled={verifying || !receiptCodeInput.trim()}
                      >
                        {verifying ? (
                          <>
                            <span className="btn-spinner" aria-hidden="true"></span>
                            <span>Verifying...</span>
                          </>
                        ) : (
                          <>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                              <polyline points="20 6 9 17 4 12"/>
                            </svg>
                            <span>Verify &amp; View</span>
                          </>
                        )}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="votes-modal-election-info">
                      <h3>{selectedReceipt?.election?.title}</h3>
                      <p className="votes-modal-success">
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                          <polyline points="20 6 9 17 4 12"/>
                        </svg>
                        <span>Receipt verified! Here are your votes:</span>
                      </p>
                    </div>

                    <div className="votes-modal-votes-list">
                      {votes.map((vote, idx) => (
                        <div key={idx} className="votes-modal-vote-item">
                          <div className="vote-position">{vote.position_name}</div>
                          <div className="vote-candidate">
                            <div className="candidate-info">
                              {vote.candidate_photo ? (
                                <img
                                  src={vote.candidate_photo}
                                  alt={vote.candidate_name}
                                  className="candidate-photo"
                                />
                              ) : (
                                <div className="candidate-photo-placeholder" aria-hidden="true">
                                  {vote.candidate_name.split(' ').map(n => n[0]).join('').substring(0, 2)}
                                </div>
                              )}
                              <div className="candidate-details">
                                <div className="candidate-name">{vote.candidate_name}</div>
                                <div className="candidate-party">{vote.party_name}</div>
                              </div>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="votes-modal-actions">
                      <button
                        type="button"
                        className="btn btn-primary votes-modal-close-full"
                        onClick={handleCloseModal}
                      >
                        Close
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </Container>
    </div>
  );
};

export default MyVotesPage;
