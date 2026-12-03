import React from 'react';
import { motion } from 'motion/react';

interface AuroraBackgroundProps {
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * React Bits-inspired animated aurora mesh background using Motion.
 */
export const AuroraBackground: React.FC<AuroraBackgroundProps> = ({
  children,
  className = '',
  style,
}) => {
  return (
    <div
      className={className}
      style={{
        position: 'relative',
        overflow: 'hidden',
        ...style,
      }}
    >
      <motion.div
        aria-hidden="true"
        animate={{
          transform: [
            'translate(-10%, -10%) scale(1)',
            'translate(8%, 6%) scale(1.12)',
            'translate(-6%, 10%) scale(1.05)',
            'translate(-10%, -10%) scale(1)',
          ],
        }}
        transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
        style={{
          position: 'absolute',
          inset: '-30%',
          background:
            'radial-gradient(circle at 30% 30%, rgba(124, 58, 237, 0.45), transparent 50%), radial-gradient(circle at 75% 65%, rgba(59, 130, 246, 0.4), transparent 50%), radial-gradient(circle at 50% 80%, rgba(16, 185, 129, 0.22), transparent 45%)',
          filter: 'blur(42px)',
          pointerEvents: 'none',
          zIndex: 0,
        }}
      />
      <div style={{ position: 'relative', zIndex: 1, width: '100%' }}>{children}</div>
    </div>
  );
};

