-- Ragco HQ / migration 11
-- Fuller descriptions for the Resources folders (shown on their cards).
update public.asset_categories set description = case slug
  when 'catalogs'       then 'Ragco product catalogs for print and for web or email, plus product sheets and the pump catalog.'
  when 'spec-sheets'    then 'Technical spec sheets for Ragco hose, gasket materials and PTFE joint sealant.'
  when 'marketing'      then 'Flyers, sell sheets and promotional materials, organized by product line.'
  when 'brand'          then 'Ragco logos in every format, plus the current member list.'
  when 'product-images' then 'Photos and renderings of Ragco branded hose for your website, quotes and catalogs.'
  when 'events'         then 'Photo galleries from Ragco conferences and meetings, and the Braddy Award.'
  when 'surplus'        then 'Surplus inventory and equipment that members are offering for sale.'
  else description end;
