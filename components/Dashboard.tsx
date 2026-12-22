
import React, { lazy } from 'react';
import { AppTab } from './appTabs';
import { UploadForm } from './UploadForm';
import { StoreImportTool } from './StoreImportTool';
import { SalesReport } from './SalesReport';
import { DashboardKPIs } from './DashboardKPIs';
import { BigDataDashboard } from './BigDataDashboard';
import { OperationsCenter } from './OperationsCenter';
import { StoreMaintenance } from './StoreMaintenance';
import { StoreCatalogManager } from './StoreCatalogManager';
import { UserManagement } from './UserManagement';
import { ImportManager } from './ImportManager';

import { LoadMonitor } from './LoadMonitor';
import { SmartInsights } from './SmartInsights';
import { FinancialDashboard } from './FinancialDashboard';
import { SalesCube } from './SalesCube';
import { MallManager } from './MallManager';
import { ComparisonsWorkspace } from './ComparisonsWorkspace';
import { ResendMessagingAdmin } from './ResendMessagingAdmin';
import { SecurityTokenAdmin } from './SecurityTokenAdmin';
import { CopilotSettings } from './CopilotSettings';

const IntegrationMonitor = lazy(() => import('./IntegrationMonitor'));

const PortalClientsManagement = lazy(() => import('./PortalClientsManagement').then(module => ({ default: module.PortalClientsManagement })));

const ImportBackup = lazy(() => import('./ImportBackup').then(module => ({ default: module.ImportBackup })));

const ImportBackupSettings = lazy(() => import('./ImportBackupSettings').then(module => ({ default: module.ImportBackupSettings })));

interface DashboardProps {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({ activeTab, setActiveTab }) => {
  switch (activeTab) {
    case 'analytics':
      return <DashboardKPIs />;
    case 'big-data':
      return <BigDataDashboard />;
    case 'operations':
      return <OperationsCenter onOpenBigData={() => setActiveTab('big-data')} />;
    case 'reports':
      return <SalesReport />;
    case 'backup-settings':
      return <ImportBackupSettings />;
    case 'import-backup':
      return <ImportBackup />;
    case 'upload':
      return <UploadForm />;
    case 'store-import':
      return <StoreImportTool />;
    case 'stores':
      return <StoreMaintenance onOpenCatalogs={() => setActiveTab('store-catalogs')} />;
    case 'store-catalogs':
      return <StoreCatalogManager />;
    case 'users':
      return <UserManagement />;
    case 'portal-clients':
      return <PortalClientsManagement />;
    case 'security':
      return <SecurityTokenAdmin />;
    case 'auto-import':
      return <ImportManager initialSection="ftp" />;
    case 'erp-webservice':
      return <ImportManager initialSection="webservice" onCloseWebserviceModal={() => setActiveTab('auto-import')} />;
    case 'integrations':
      return <IntegrationMonitor />;
    case 'monitor':
      return <LoadMonitor />;
    case 'financial':
      return <FinancialDashboard />;
    case 'insights':
      return <SmartInsights />;
    case 'cube':
      return <SalesCube />;
    case 'malls':
      return <MallManager />;
    case 'comparisons':
      return <ComparisonsWorkspace />;
    case 'messaging':
      return <ResendMessagingAdmin />;
    case 'copilot':
      return <CopilotSettings />;
    default:
      return <DashboardKPIs />;
  }
};
