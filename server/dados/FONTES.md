# Fontes dos dados geográficos

## municipios-br.json e estados-br.json
Convertidos de `csv/municipios.csv` e `csv/estados.csv` do projeto
[kelvins/municipios-brasileiros](https://github.com/kelvins/municipios-brasileiros)
(código IBGE, nome, UF, latitude, longitude, DDD e capital de cada município).
Licença MIT, reproduzida abaixo.

## public/geo/estados-br.geojson
Contorno dos 27 estados, da API de malhas do IBGE
(`servicodados.ibge.gov.br/api/v3/malhas/paises/BR?intrarregiao=UF&qualidade=minima`),
dado aberto do governo federal. Coordenadas arredondadas em 3 casas decimais.

---

MIT License

Copyright (c) 2016 Kelvin S. do Prado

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
