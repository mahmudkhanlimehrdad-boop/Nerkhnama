import React from 'react';

export const BrandLogo: React.FC<{className?: string}> = ({className = 'w-8 h-8'}) => (
  <img
    src="/assets/aistudio/download_36697770.jpeg"
    alt="لوگوی نرخ‌نما"
    className={`${className} rounded-lg object-cover border border-[#f89640]/30 shadow-sm`}
  />
);
