import React from 'react';
import { AnimatePresence, motion } from 'motion/react';

export const AnimatedTabPanel: React.FC<{
  tabKey: string;
  children: React.ReactNode;
}> = ({ tabKey, children }) => {
  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={tabKey}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: -6 }}
        transition={{ duration: 0.18, ease: 'easeOut' }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
};

export const StaggerItem: React.FC<{
  index?: number;
  children: React.ReactNode;
}> = ({ index = 0, children }) => {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.24, delay: Math.min(index * 0.05, 0.3), ease: 'easeOut' }}
    >
      {children}
    </motion.div>
  );
};

