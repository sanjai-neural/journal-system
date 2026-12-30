import React, { useState } from 'react';
import { PageHeader, Tabs } from '../../components/ui/index.js';
import { PaymentsTable } from '../../components/admin/PaymentsTable.js';
import { PaymentSettingsPanel } from '../../components/admin/PaymentSettingsPanel.js';

export const AdminPaymentsPage: React.FC = () => {
  const [tab, setTab] = useState('fees');
  return (
    <div className="space-y-6">
      <PageHeader
        title="Payments"
        subtitle="Publication fees, and the Razorpay account that receives them."
      />
      <Tabs
        label="Payment sections"
        activeId={tab}
        onChange={setTab}
        tabs={[
          { id: 'fees', label: 'Fees', content: <PaymentsTable /> },
          { id: 'settings', label: 'Settings', content: <PaymentSettingsPanel /> },
        ]}
      />
    </div>
  );
};
