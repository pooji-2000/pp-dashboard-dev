import feniLanka from '../../../../attached_assets/fenianka_logo_u_1792386999447.png';
import lakdhanaviBangla from '../../../../attached_assets/lakdhanavi_bangla_1792386999447.jpg';
import ltlHoldings from '../../../../attached_assets/LTL_Logo2_1792386999448.jpg';
import makariGad from '../../../../attached_assets/makarigad-logo_1792386999448.png';
import assupiniella from '../../../../attached_assets/nividhu_assupiniella_1792386999448.jpg';
import belihuloya from '../../../../attached_assets/nividu_1792386999449.png';
import pawandanavi from '../../../../attached_assets/pavandhanavi_1792386999449.png';
import rajLanka from '../../../../attached_assets/rajlanka_logo_1792386999450.png';
import sobadhanavi from '../../../../attached_assets/Sobadhanavi_1792386999450.png';
import yugadhanavi from '../../../../attached_assets/WCP_1792386999451.png';

export const ltlHoldingsLogo = ltlHoldings;

const plantLogos: Record<string, string> = {
  'yugadhanavi': yugadhanavi,
  'sobadhanavi': sobadhanavi,
  'pawandanavi': pawandanavi,
  'assupiniella': assupiniella,
  'belihuloya': belihuloya,
  'makari-gad': makariGad,
  'raj-lanka': rajLanka,
  'lakdhanavi-bangla': lakdhanaviBangla,
  'feni-lanka': feniLanka,
};

export function getPlantLogo(plantId: string): string | undefined {
  return plantLogos[plantId];
}
