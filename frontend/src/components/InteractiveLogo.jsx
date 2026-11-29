import React from 'react';
import CatLogo from './CatLogo';

/** Brand mark used in auth / legal headers. Eyes follow the cursor (see CatLogo). */
const InteractiveLogo = ({ width = 32, height, style = {}, ...props }) => (
    <CatLogo size={width || height || 32} style={{ verticalAlign: 'middle', ...style }} {...props} />
);

export default InteractiveLogo;
