import React from 'react';
import { motion } from 'motion/react';

interface BlurTextProps {
  text: string;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * React Bits-inspired word-by-word BlurText reveal using Motion.
 */
export const BlurText: React.FC<BlurTextProps> = ({ text, className, style }) => {
  const words = text.split(' ');
  return (
    <span className={className} style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '0.28em', ...style }}>
      {words.map((word, idx) => (
        <motion.span
          key={`${word}-${idx}`}
          initial={{ opacity: 0, filter: 'blur(8px)', y: 8 }}
          animate={{ opacity: 1, filter: 'blur(0px)', y: 0 }}
          transition={{ duration: 0.38, delay: idx * 0.045, ease: 'easeOut' }}
          style={{ display: 'inline-block' }}
        >
          {word}
        </motion.span>
      ))}
    </span>
  );
};

interface ShinyTextProps {
  text: string;
  style?: React.CSSProperties;
}

/**
 * React Bits-inspired animated gradient ShinyText.
 */
export const ShinyText: React.FC<ShinyTextProps> = ({ text, style }) => {
  return (
    <motion.span
      animate={{ backgroundPosition: ['0% 50%', '100% 50%', '0% 50%'] }}
      transition={{ duration: 5, repeat: Infinity, ease: 'linear' }}
      style={{
        backgroundImage: 'linear-gradient(90deg, #a78bfa, #60a5fa, #34d399, #a78bfa)',
        backgroundSize: '200% auto',
        WebkitBackgroundClip: 'text',
        backgroundClip: 'text',
        color: 'transparent',
        display: 'inline-block',
        ...style,
      }}
    >
      {text}
    </motion.span>
  );
};

