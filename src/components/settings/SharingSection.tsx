// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useNavigate } from 'react-router-dom';
import ProjectSharingPanel from './ProjectSharingPanel';

interface SharingSectionProps {
  productId: string;
  productName: string;
}

/**
 * Settings-page sharing entry point. All logic lives in ProjectSharingPanel
 * (which is also reused by the homepage ShareDialog modal). Setting
 * `withSectionWrapper` here gives the Settings page its expected
 * "Sharing" Section heading; ShareDialog renders the panel without it.
 */
export default function SharingSection({ productId, productName }: SharingSectionProps) {
  const navigate = useNavigate();
  // After a Leave (v0.60.3): off the product's page, which would otherwise be refused on its next
  // read, and onto Products, which says what happened. `replace`, so Back does not return to it.
  const onLeft = (name: string) => navigate('/', { replace: true, state: { leftProduct: name } });
  return <ProjectSharingPanel productId={productId} productName={productName} withSectionWrapper onLeft={onLeft} />;
}
