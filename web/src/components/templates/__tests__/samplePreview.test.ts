import { samplePreview } from '../samplePreview';

describe('Classic library previews', () => {
  it('renders sample fields without modifying the source used for editing', () => {
    const templateHtml = '<h1>{{ greeting }}</h1><p>{{daysLeft}} days</p>';
    const metadata = {
      templateHtml,
      sampleData: { greeting: 'Welcome', daysLeft: 0 },
    };
    expect(samplePreview(metadata)).toBe('<h1>Welcome</h1><p>0 days</p>');
    expect(metadata.templateHtml).toBe(templateHtml);
  });

  it('escapes sample values and ignores inherited fields', () => {
    const metadata = { sampleData: { title: '<Sale> & "Offers"' } };
    expect(samplePreview(metadata, '<p>{{title}}{{constructor}}</p>')).toBe(
      '<p>&lt;Sale&gt; &amp; &quot;Offers&quot;</p>',
    );
  });

  it('uses the existing render when supplied', () => {
    expect(samplePreview({ renderedHtml: '<b>Saved</b>' }, '{{title}}')).toBe(
      '<b>Saved</b>',
    );
  });
});
