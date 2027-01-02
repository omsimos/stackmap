# Third-party notices

stackmap is MIT-licensed (see [LICENSE](LICENSE)). It builds on the work below.

## Shipped inside the viewer (every delivered HTML file, and `dist/viewer.html` in the npm package)

| Component | Version | License | Copyright |
|---|---|---|---|
| React, React DOM, scheduler | 19.3.0 / 0.28.0 | MIT | Meta Platforms, Inc. and affiliates |
| d3-zoom, d3-selection, d3-transition, d3-dispatch, d3-drag, d3-interpolate, d3-color, d3-timer | 3.x | ISC | 2010–2022 Mike Bostock |
| d3-ease | 3.0.1 | BSD-3-Clause | 2010–2021 Mike Bostock; 2001 Robert Penner |
| lucide-react | 1.48.0 | ISC | 2026 Lucide Icons and Contributors |
| html-to-image | 1.11.13 | MIT | 2017–2025 W.Y. |
| Simple Icons (689 marks) | 16.x | CC0-1.0, except the marks under [Brand marks](#brand-marks) | public domain dedication; marks remain trademarks of their owners |
| gilbarbara/logos, via LogoForge (117 marks, redrawn as single paths) | ded1549 | CC0-1.0 | public domain dedication; marks remain trademarks of their owners |
| Geist, Geist Mono (Latin subset, via @fontsource-variable) | 5.3.0 | SIL OFL 1.1 | 2024 The Geist Project Authors — full license below |

### Brand marks

These marks come from Simple Icons under their own licences. They are changed from the originals: each is redrawn as a single shape, and the viewer draws it in the colour of the card. The MIT text is [below](#mit-license-text-react-html-to-image-zod-brand-marks).

<!-- brand-credits -->
| Mark | Licence | Source |
|---|---|---|
| AIOHTTP (`aiohttp`) | [Apache-2.0](#apache-license-20-brand-marks) | https://github.com/aio-libs/aiohttp/blob/fb5fe72b1bca3b899af579d376f5fe45745410e4/docs/aiohttp-plain.svg |
| Airbrake (`airbrake`) | [Apache-2.0](#apache-license-20-brand-marks) | https://github.com/airbrake/slate/blob/c116f2968bcf4dfda126511de0a2d0f0dc8b6a8e/source/images/logo.svg |
| Android (`android`) | [CC-BY-3.0](https://creativecommons.org/licenses/by/3.0/) | https://partnermarketinghub.withgoogle.com/brands/android/visual-identity/visual-identity/logo-lock-ups |
| Angular (`angular`) | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) | https://angular.dev/press-kit |
| Apache Airflow (`apacheairflow`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Cassandra (`apachecassandra`) | [Apache-2.0](#apache-license-20-brand-marks) | https://www.apache.org/logos |
| Apache Cordova (`apachecordova`) | [Apache-2.0](#apache-license-20-brand-marks) | https://cordova.apache.org/artwork |
| Apache CouchDB (`apachecouchdb`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Druid (`apachedruid`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache ECharts (`apacheecharts`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Flink (`apacheflink`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Groovy (`apachegroovy`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Hadoop (`apachehadoop`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache HBase (`apachehbase`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Hive (`apachehive`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache JMeter (`apachejmeter`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Kafka (`apachekafka`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Maven (`apachemaven`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Parquet (`apacheparquet`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Pulsar (`apachepulsar`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Solr (`apachesolr`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Spark (`apachespark`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Superset (`apachesuperset`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Apache Tomcat (`apachetomcat`) | [Apache-2.0](#apache-license-20-brand-marks) | https://apache.org/logos |
| Bootstrap (`bootstrap`) | MIT, © 2011–2026 The Bootstrap Authors | https://getbootstrap.com/docs/5.3/about/brand |
| Debian (`debian`) | [CC-BY-SA-3.0](https://creativecommons.org/licenses/by-sa/3.0/) | https://www.debian.org/logos |
| Deno (`deno`) | MIT, © 2018–2024 the Deno authors | https://github.com/denoland/docs/blob/5dee713844c7447f80acd4093caa9d350d80bf36/static/img/logo.svg |
| Fluentd (`fluentd`) | [Apache-2.0](#apache-license-20-brand-marks) | https://docs.fluentd.org/quickstart/logo |
| Gin (`gin`) | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) | https://github.com/gin-gonic/logo/blob/eecb3150aa7ce5a77b97fd834276b2b6958eaa9d/wb.svg |
| Git (`git`) | [CC-BY-3.0](https://creativecommons.org/licenses/by/3.0/) | https://git-scm.com/community/logos |
| GitHub Copilot (`githubcopilot`) | MIT, © 2026 GitHub Inc. | https://primer.style/foundations/icons/copilot-24 |
| Gleam (`gleam`) | [Apache-2.0](#apache-license-20-brand-marks) | https://gleam.run |
| GNU Bash (`gnubash`) | MIT, © 2016 ol' dirty bashnerds | https://github.com/odb/official-bash-logo/tree/61eff022f2dad3c7468f5deb4f06652d15f2c143 |
| Godot Engine (`godotengine`) | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) | https://godotengine.org/press |
| JavaScript (`javascript`) | MIT, © 2011 Christopher Williams | https://github.com/voodootikigod/logo.js/blob/1544bdeed6d618a6cfe4f0650d04ab8d9cfa76d9/js.svg |
| Jekyll (`jekyll`) | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) | https://github.com/jekyll/brand/blob/8302ad3ecf045054a095020729a8d2cc7005faf8/jekyll-logo-black.svg |
| Jenkins (`jenkins`) | [CC-BY-SA-3.0](https://creativecommons.org/licenses/by-sa/3.0/) | https://get.jenkins.io/art/ |
| Mantine (`mantine`) | MIT, © 2021 Vitaly Rtishchev | https://github.com/mantinedev/mantine/blob/f2da0287bfcda19dcf7866f4d03a05d1ee7b49f7/docs/src/images/logo.svg |
| Neovim (`neovim`) | [CC-BY-SA-3.0](https://creativecommons.org/licenses/by-sa/3.0/) | https://neovim.io |
| OpenTelemetry (`opentelemetry`) | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) | https://cncf-branding.netlify.app/projects/opentelemetry/ |
| PHP (`php`) | [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) | https://php.net/download-logos.php |
| R (`r`) | [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) | https://www.r-project.org/logo/ |
| RocksDB (`rocksdb`) | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) | https://github.com/facebook/rocksdb/blob/9ed96703d11a1cf4af0e1c1db0e4a6057a8e5d42/docs/static/logo.svg |
| Rocky Linux (`rockylinux`) | [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) | https://github.com/rocky-linux/branding/blob/94e97dd30b87d909cc4f6a6838a2926f77f9ac47/logo/src/icon-black.svg |
| Ruby (`ruby`) | [CC-BY-SA-2.5](https://creativecommons.org/licenses/by-sa/2.5/) | https://www.ruby-lang.org/en/about/logo/ |
| Rust (`rust`) | [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) | https://www.rust-lang.org |
| Sanity (`sanity`) | MIT, © 2026 Sanity.io | https://github.com/sanity-io/logos/blob/e298a1ac2757c83910fe08b496a115bc9aef06bd/src/sanityMonogram.tsx |
| Solidity (`solidity`) | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) | https://docs.soliditylang.org/en/v0.8.6/brand-guide.html |
| SQLAlchemy (`sqlalchemy`) | MIT, © 2005–2026 SQLAlchemy authors and contributors | https://commons.wikimedia.org/wiki/File:SQLAlchemy.svg |
| Storybook (`storybook`) | MIT, © 2017 Storybooks | https://github.com/storybookjs/brand/tree/6f4d67f65f8275c53c310a73a8da6c6e96c8488c |
| TypeORM (`typeorm`) | MIT, © 2015–2025 TypeORM | https://github.com/typeorm/typeorm/blob/e7649d2746f907ff36b1efb600402dedd5f5a499/resources/logo_big.png |
| V (`v`) | MIT, © 2019 Don Alfons Nisnoni | https://github.com/vlang/v-logo/blob/eec050c901ed3afefce8cbe56092d55ed6770706/dist/v-logo.svg |
| Vuetify (`vuetify`) | MIT, © 2016–now Vuetify, LLC | https://vuetifyjs.com/resources/brand-kit |
| Yarn (`yarn`) | [CC-BY-4.0](https://creativecommons.org/licenses/by/4.0/) | https://github.com/yarnpkg/assets/blob/76d30ca2aebed5b73ea8131d972218fb860bd32d/yarn-kitten-circle.svg |
| Zig (`zig`) | [CC-BY-SA-4.0](https://creativecommons.org/licenses/by-sa/4.0/) | https://github.com/ziglang/logo/blob/6446ba8e37a0651da720d8869e1ce9264fa0c0b9/zig-mark.svg |
| Zod (`zod`) | MIT, © 2025 Colin McDonnell | https://github.com/colinhacks/zod/blob/ff89187172ac6aa4a6264592980d1628ee785242/logo/Logo%20White.ai |
<!-- /brand-credits -->

## Shipped inside the CLI bundle (`dist/cli.js`)

| Component | Version | License | Copyright |
|---|---|---|---|
| zod | 4.6.5 | MIT | 2025 Colin McDonnell |

## Runtime dependency (installed by npm, not bundled)

| Component | Version | License |
|---|---|---|
| elkjs (Eclipse Layout Kernel) | 0.12.x | EPL-2.0 OR GPL-3.0-or-later — used unmodified as a separate package; source at https://github.com/kieler/elkjs |

## Adapted documentation

Parts of `skill/references/authoring-contract.md` are adapted from [archify](https://github.com/tt-a1i/archify), used under its license, which is reproduced below and in [skill/LICENSE](skill/LICENSE):

```text
MIT License

Copyright (c) 2026 tt-a1i (Archify)
Copyright (c) 2025 Cocoon AI

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## MIT license text (React, html-to-image, zod, brand marks)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.

## ISC license text (d3 modules, lucide)

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

## BSD-3-Clause (d3-ease)

Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met: (1) redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer; (2) redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the documentation and/or other materials provided with the distribution; (3) neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this software without specific prior written permission. THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES ARE DISCLAIMED.

## Apache License 2.0 (brand marks)

```text
Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```

## SIL Open Font License 1.1 (Geist, Geist Mono)

```
Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font) Geist-Italic[wght].ttf: Copyright 2024 The Geist Project Authors (https://github.com/vercel/geist-font)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.
```
