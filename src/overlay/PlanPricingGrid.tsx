import React from 'react';
import {
  PublicPricingSnapshot,
  resolveExtensionPlanStates,
} from '../shared/pricing';
import { LicenceType, PlanTier } from '../shared/capabilities';

interface PlanPricingGridProps {
  pricing: PublicPricingSnapshot;
  plan: PlanTier;
  licenceType: LicenceType;
  onUpgradeLifetime: () => void;
}

export const PlanPricingGrid: React.FC<PlanPricingGridProps> = ({
  pricing,
  plan,
  licenceType,
  onUpgradeLifetime,
}) => {
  const plans = resolveExtensionPlanStates(pricing, { plan, licenceType });
  const freePlan = plans.find((p) => p.id === 'free');
  const cardOrder: Record<string, number> = { monthly: 0, yearly: 1, lifetime: 2 };
  const proCards = plans
    .filter((p) => p.id !== 'free')
    .sort((a, b) => (cardOrder[a.id] ?? 9) - (cardOrder[b.id] ?? 9));

  return (
    <div className="clipnu-pricing-layout">
      {/* Three Equally Sized Pro Plan Cards matching website pricing-section.tsx */}
      <div
        className="clipnu-plan-compare-grid clipnu-three-card-grid"
        role="list"
        aria-label="Clipki Pro plans"
      >
        {proCards.map((item) => (
          <div
            key={item.id}
            role="listitem"
            className={`clipnu-plan-compare-card ${item.isProminent ? 'pro prominent' : ''} ${item.isActive ? 'active-plan' : ''} ${item.id === 'monthly' || item.id === 'yearly' ? 'coming-soon-plan' : ''}`}
          >
            <div className="clipnu-plan-compare-head">
              <div className="clipnu-plan-head-row">
                <span className="clipnu-plan-compare-name">{item.name}</span>
                {item.statusLabel && (
                  <span
                    className={`clipnu-plan-status-badge ${item.isActive ? 'is-active' : 'is-muted'}`}
                  >
                    {item.statusLabel}
                  </span>
                )}
              </div>

              <div className="clipnu-plan-price-row">
                <span className="clipnu-plan-compare-price">{item.priceText}</span>
                {item.referencePriceText && (
                  <span className="clipnu-plan-ref-price">{item.referencePriceText}</span>
                )}
              </div>

              {item.priceSubtext && (
                <span className="clipnu-plan-price-sub">{item.priceSubtext}</span>
              )}
            </div>

            <ul className="clipnu-plan-compare-list">
              {item.features.map((feat) => (
                <li key={feat}>{feat}</li>
              ))}
            </ul>

            {item.ctaLabel && (
              <div className="clipnu-plan-card-cta">
                {item.canCheckout ? (
                  <button
                    type="button"
                    className="clipnu-save-clip-btn full-width"
                    onClick={onUpgradeLifetime}
                  >
                    {item.ctaLabel}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="clipnu-settings-secondary-btn full-width"
                    disabled
                    aria-disabled="true"
                  >
                    {item.ctaLabel}
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      {/* Free Base Plan Summary Strip (matches website pricing footer note) */}
      {freePlan && (
        <div
          className={`clipnu-free-plan-bar ${freePlan.isActive ? 'is-active' : ''}`}
          role="region"
          aria-label="Free plan status"
        >
          <div className="clipnu-free-plan-info">
            <span className="clipnu-free-plan-title">
              {freePlan.name} ({freePlan.priceText})
            </span>
            <span className="clipnu-free-plan-meta">
              {freePlan.features.join(' · ')}
            </span>
          </div>
          {freePlan.statusLabel && (
            <span
              className={`clipnu-plan-status-badge ${freePlan.isActive ? 'is-active' : 'is-muted'}`}
            >
              {freePlan.statusLabel}
            </span>
          )}
        </div>
      )}
    </div>
  );
};
