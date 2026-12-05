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

export const Tilt3DCard: React.FC<{
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}> = ({ children, className = 'vmn-card', style }) => {
  const [tilt, setTilt] = React.useState({ rx: 0, ry: 0 });
  return (
    <motion.div
      className={className}
      style={{ transformStyle: 'preserve-3d', perspective: 900, ...style }}
      animate={{ rotateX: tilt.rx, rotateY: tilt.ry }}
      transition={{ type: 'spring', stiffness: 260, damping: 22 }}
      onMouseMove={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = (e.clientX - rect.left) / rect.width - 0.5;
        const y = (e.clientY - rect.top) / rect.height - 0.5;
        setTilt({ rx: -y * 5, ry: x * 5 });
      }}
      onMouseLeave={() => setTilt({ rx: 0, ry: 0 })}
    >
      {children}
    </motion.div>
  );
};

