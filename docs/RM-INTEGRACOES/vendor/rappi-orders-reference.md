Title: Developer Portal | Rappi

URL Source: https://dev-portal.rappi.com/pt/api-reference/orders/

Published Time: Wed, 09 Dec 2026 21:01:11 GMT

Markdown Content:
## Pedidos

Recursos de pedidos permitem que você interaja com os pedidos da sua loja.

A tabela abaixo apresenta o conteúdo do recurso de pedidos:

| Recurso | Descrição |
| --- | --- |
| [`GET orders`](https://dev-portal.rappi.com/pt/api-reference/orders/#get-orders) | Gera uma lista de novos pedidos criados. |
| [`GET orders/status/sent`](https://dev-portal.rappi.com/pt/api-reference/orders/#get-orders-status-sent) | Gera uma lista de novos pedidos criados em status `SENT` |
| [`PUT orders/{orderId}/take/{cookingTime}`](https://dev-portal.rappi.com/pt/api-reference/orders/#put-orders-order-id-take-cooking-time) | Aceita um pedido para iniciar a preparação. |
| [`PUT orders/{orderId}/reject`](https://dev-portal.rappi.com/pt/api-reference/orders/#put-orders-order-id-reject) | Recusa um pedido. |
| [`POST orders/{orderId}/ready-for-pickup`](https://dev-portal.rappi.com/pt/api-reference/orders/#post-orders-order-id-ready-for-pickup) | Confirma que o pedido está pronto para entrega. |
| [`GET orders/{orderId}/events`](https://dev-portal.rappi.com/pt/api-reference/orders/#get-orders-order-id-events) | Gera os últimos eventos de um pedido. |

## GET orders

Use esse endpoint para obter uma lista com os novos pedidos para as lojas do aliado autenticado.

### URL do Endpoint

Utilize esta URL para fazer uma solicitação com este endpoint:

`https://{COUNTRY_DOMAIN}/api/v2/restaurants-integrations-public-api/orders`

`{COUNTRY_DOMAIN}`: Este é o domínio do seu país no Rappi. [Veja os demais domínios por país.](https://dev-portal.rappi.com/pt/api-reference/content/#dominios)

### Propriedades do Endpoint

Este recurso tem as propriedades a seguir:

|  |  |
| --- | --- |
| Formato de resposta | `JSON` |
| Requerimentos de autenticação | Token |

### Parâmetros

Este endpoint aceita os parâmetros opcionais a seguir:

| Parâmetro | Descrição |
| --- | --- |
| `{storeId}` | Gera os pedidos de uma loja especifica |

### Códigos de Resposta

Estes são os possíveis códigos de resposta neste endpoint:

### Exemplo de Solicitação

Este é um exemplo de uma solicitação de API usando este endpoint:

`GET https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders`

> Este é um exemplo de solicitação:

```
URL url = new URL("https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders");

HttpURLConnection connection = (HttpURLConnection) url.openConnection();
connection.setRequestMethod("GET");
connection.setRequestProperty("User-Agent", "Mozilla/5.0");
connection.setRequestProperty("Content-Type", "application/json");
connection.setRequestProperty("Accept", "application/json");
connection.setRequestProperty("x-authorization", "Bearer YOUR_TOKEN");

try (BufferedReader br = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
  StringBuilder response = new StringBuilder();
  String responseLine;
  while ((responseLine = br.readLine()) != null) {
    response.append(responseLine.trim());
  }
  System.out.println("Response body: " + response.toString());
}
System.out.println("Response Code : " + connection.getResponseCode());
```

### Exemplo de Resposta

> Este é um exemplo de resposta:

```
[
  {
    "order_detail": {
      "order_id": "392625",
      "delivery_operation_type": "regular",
      "cooking_time": 10,
      "min_cooking_time": 5,
      "max_cooking_time": 20,
      "created_at": "2019-04-10T11:12:57.000Z",
      "delivery_method": "delivery",
      "payment_method": "cc",
      "delivery_information": {
        "city": "Ciudad de México",
        "complete_address": "Nombre de la calle 5050. Barrio. 12345. Ciudad De México",
        "street_number": "5050",
        "neighborhood": "Barrio",
        "complement": "Portón verde",
        "postal_code": "12345",
        "street_name": "Nombre de la calle",
        "has_reverse_geocoding_result": true,
        "match_original_address": true,
        "match_geocoding_address": true
      },
      "billing_information": {
        "address": "148  Davis Court",
        "billing_type": "Bill",
        "document_number": "32432342",
        "document_type": "DNI",
        "email": "client@gmail.com",
        "name": "John Doe",
        "phone": "43333222"
      },
      "totals": {
        "total_products": 204000,
        "total_discounts": 173685,
        "total_order": 204180,
        "total_to_pay": 0,
        "discount_by_support": 0,
        "charges": {
          "shipping": 50,
          "service_fee": 100
        },
        "other_totals": {
          "tip": 30,
          "total_rappi_pay": 0,
          "total_rappi_credits": 0
        }
      },
      "items": [
        {
          "sku": "1234",
          "id": "2089918083",
          "name": "Chicken and Apple Salad",
          "type": "PRODUCT",
          "comments": "No vinegar",
          "price": 28900,
          "quantity": 3,
          "subitems": [
            {
              "sku": "11",
              "id": "10005260",
              "name": "Burrata Cheese",
              "type": "TOPPING",
              "price": 13500,
              "quantity": 1
            }
          ]
        },
        {
          "id": "2089918082",
          "name": "Seafood Salad",
          "comments": "",
          "price": 34900,
          "quantity": 2,
          "subitems": [
            {
              "id": "9928277",
              "name": "With white vinaigrette",
              "price": 0,
              "quantity": 1
            },
            {
              "id": "10005257",
              "name": "Ricotta Cheese",
              "price": 3500,
              "quantity": 1
            }
          ]
        }
      ],
      "delivery_discount": {
        "total_percentage_discount": 100,
        "total_value_discount": 50
      },
      "discounts": [
        {
          "value": 7600,
          "description": "Envío gratis",
          "title": "Envío gratis",
          "product_id": null,
          "sku": null,
          "type": "shipping",
          "raw_value": 100,
          "value_type": "percentage",
          "max_value": null,
          "is_pro_reward_coupon": null,
          "is_pro_cashback": null,
          "includes_toppings": false,
          "percentage_by_rappi": 100,
          "percentage_by_partners": 0,
          "amount_by_rappi": 7600,
          "amount_by_partner": 0,
          "discount_product_units": 0,
          "discount_product_unit_value": null
        },
        {
          "value": 100,
          "description": "Disfruta de 20% de descuento en productos seleccionados.",
          "title": "Disfruta de 20% de descuento en productos seleccionados.",
          "product_id": 2089918082,
          "sku": 2089918082,
          "type": "offer_by_product",
          "raw_value": 20,
          "value_type": "percentage",
          "max_value": null,
          "is_pro_reward_coupon": null,
          "is_pro_cashback": null,
          "includes_toppings": false,
          "percentage_by_rappi": 0,
          "percentage_by_partners": 100,
          "amount_by_rappi": 0,
          "amount_by_partner": 100,
          "discount_product_units": 1,
          "discount_product_unit_value": 100
        }
      ],
      "vendors": [
        {
          "id": 100200300,
          "type": "tuweb",
          "vendor_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
          "flow_type": "ai-agent"
        }
      ]
    },
    "customer": {
      "first_name": "John",
      "last_name": "Doe",
      "phone_number": "3163535",
      "document_number": "34545678",
      "user_type": "USER_VIP"
    },
    "store": {
      "internal_id": "30000011",
      "external_id": "123445",
      "name": "Store 1"
    }
  }
]
```

Esta tabela descreve os objetos dentro da resposta de exemplo:

| Campo | Descrição |
| --- | --- |
| `order_detail` _array of objects_ | Propriedades dos detalhes do pedido. |
| `order_detail.order_id` _string_ | Identificador do pedido. |
| `order_detail.delivery_operation_type` _string_ | Identificador do tipo de pedido: tipo turbo ou tipo regular. |
| `order_detail.cooking_time` _integer_ | Tempo de preparo previsto do pedido. |
| `order_detail.min_cooking_time` _integer_ | Tempo mínimo de preparo em minutos para o pedido. |
| `order_detail.max_cooking_time` _integer_ | Tempo máximo de preparo em minutos para o pedido. |
| `order_detail.created_at` _string_ | Data de criação do pedido. |
| `order_detail.place_at` _string_ | Data e hora para a qual o cliente agendou o pedido, no horário local da loja (`yyyy-MM-dd HH:mm:ss`). Opcional — presente apenas em pedidos agendados; ausente nos demais. |
| `order_detail.delivery_method` _string_, _enumerable_ | Método de entrega do pedido. Opções disponíveis: `delivery`,`marketplace`, `pickup`. |
| `order_detail.payment_method` _string_, _enumerable_ | Metodo de pagamento do pedido. Opções disponíveis: `rappi_pay`, `cc`, `cash`, `paypal`, `edenred`, `webpay`, `masterpass`, `dc`, `pos_terminal`, `elo`, `sodexo`, `vale_r`, `ticket_r`, `alelo`, `visa_checkout`,`google_pay`, `apple_pay`, `rappicorp`, `PSE`, `PIX`, `unknown`. **(É importante levar em consideração que o Rappi está constantemente aceitando novas formas de pagamento, portanto esta lista pode variar ao longo do tempo e não é necessário validá-la.)** |
| `order_detail.delivery_information` _object_ | Propriedades do endereço de entrega. |
| `order_detail.delivery_information.city` _string_ | Cidade do endereço de entrega |
| `order_detail.delivery_information.complete_address` _string_ | Endereço de entrega com todos os campos. Para pedidos `marketplace` no MX segue o formato postal mexicano `{street_name} {street_number}, {neighborhood}, {postal_code} {city}` (p. ex. `Av. Insurgentes Sur 1602, Crédito Constructor, 03940 Ciudad de México`); os componentes ausentes são omitidos junto com o separador. |
| `order_detail.delivery_information.street_number` _string_ | Rua |
| `order_detail.delivery_information.neighborhood` _string_ | Bairro do endereço de entrega |
| `order_detail.delivery_information.complement` _string_ | Informação adicional do endereço de entrega |
| `order_detail.delivery_information.postal_code` _string_ | CEP do endereço |
| `order_detail.delivery_information.street_name` _string_ | Nome da rua do endereço de entrega |
| `order_detail.delivery_information.lat` _string_ | Latitude do endereço de entrega, como string. Sempre presente em pedidos `marketplace` no MX (omitida apenas quando o pedido não traz coordenadas); em qualquer outro pedido, apenas quando a geolocalização está habilitada para a loja. |
| `order_detail.delivery_information.lng` _string_ | Longitude do endereço de entrega, como string. Sempre presente em pedidos `marketplace` no MX (omitida apenas quando o pedido não traz coordenadas); em qualquer outro pedido, apenas quando a geolocalização está habilitada para a loja. |

**Campos obrigatórios de `delivery_information` por país**

A tabela a seguir especifica quais campos são obrigatórios por país. Campos marcados com `✓` são obrigatórios para aquele país. Campos marcados com `-` não são obrigatórios para aquele país.

> `lat` e `lng` não estão incluídos nesta tabela: para pedidos `marketplace` no MX estão sempre presentes (omitidos apenas quando o pedido não traz coordenadas); em qualquer outro pedido só são incluídos quando a geolocalização está habilitada para a loja. `street_shorcut` (BR, PE) tem um typo conhecido — o 't' ausente de "shortcut" é intencional e mantido por estabilidade da API. `address` (CL, AR, Outros) está deprecado; use `complete_address` no lugar.

| Campo | CL | AR | BR | MX | PE | CO | Outros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `city` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `neighborhood` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `postal_code` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `complete_address` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `complement` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `has_reverse_geocoding_result` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `match_original_address` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `match_geocoding_address` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `street_name` | ✓ | ✓ | ✓ | ✓ | ✓ | - | - |
| `street_number` | ✓ | ✓ | ✓ | ✓ | ✓ | - | - |
| `description` | ✓ | ✓ | - | - | - | - | ✓ |
| `district` | ✓ | - | - | - | - | - | - |
| `address`_(obsoleto)_ | ✓ | ✓ | - | - | - | - | ✓ |
| `street_shorcut` | - | - | ✓ | - | ✓ | - | - |
| `federal_unit` | - | - | ✓ | - | - | - | - |
| `complete_main_street` | - | - | - | - | - | ✓ | - |
| `complete_main_street_number` | - | - | - | - | - | ✓ | - |
| `main_street_number_or_name` | - | - | - | - | - | ✓ | - |
| `main_street_type` | - | - | - | - | - | ✓ | - |
| `main_street_prefix` | - | - | - | - | - | ✓ | - |
| `main_street_prefix_letter` | - | - | - | - | - | ✓ | - |
| `main_street_number_letter` | - | - | - | - | - | ✓ | - |
| `main_street_quadrant` | - | - | - | - | - | ✓ | - |
| `complete_complementary_street` | - | - | - | - | - | ✓ | - |
| `complementary_street_without_meter` | - | - | - | - | - | ✓ | - |
| `complementary_street_number` | - | - | - | - | - | ✓ | - |
| `complementary_street_letter` | - | - | - | - | - | ✓ | - |
| `complementary_street_quadrant` | - | - | - | - | - | ✓ | - |
| `complementary_street_prefix` | - | - | - | - | - | ✓ | - |
| `complementary_street_prefix_letter` | - | - | - | - | - | ✓ | - |
| `meter` | - | - | - | - | - | ✓ | - |

| Campo | Descrição |
| --- | --- |
| `order_detail.billing_information` _array of objects_ | Propriedades de faturação do pagamento . |
| `order_detail.billing_information.address` _string_ | Endereço de entrega do pedido. |
| `order_detail.billing_information.billing_type` _string_ | Tipo de pagamento do pedido. |
| `order_detail.billing_information.document_number` _string_ | Número de documento do cliente. |
| `order_detail.billing_information.document_type` _string_ | Tipo de documento do cliente. |
| `order_detail.billing_information.email` _string_ | E-mail estabelecido para receber informações de faturamento. |
| `order_detail.billing_information.name` _string_ | Nome estabelecido para faturamento. |
| `order_detail.billing_information.phone` _string_ | Telefone estabelecido para faturamento. |
| `order_detail.totals` _array of objects_ | Propriedades do valor total do pedido. |
| `order_detail.totals.total_products` _integer_ | Total dos produtos sem descontos. |
| `order_detail.totals.total_discounts` _integer_ | Total de produtos com desconto no pedido. |
| `order_detail.totals.total_order` _integer_ | Valor total recebida pelo restaurante. Quando o método de entrega é `marketplace` este campo inclui gorjetas e taxas de entrega. Para outras formas de entrega, este campo contém apenas o valor total de todos os produtos. Em todos os casos, este campo inclui os descontos assumidos pelo restaurante. |
| `order_detail.totals.total_to_pay` _integer_ | Total que o cliente paga ao entregador. Aplicado apenas quando o método de entrega é `marketplace` ou `pickup`, e o pagamento é feito em: `cash`. |
| `order_detail.totals.discount_by_support` _integer_ | Desconto dado ao cliente pela equipe de suporte do Rappi. |
| `order_detail.totals.charges` _array of objects_ | Propriedades de taxas adicionais do pedido . |
| `order_detail.totals.charges.shipping` _integer_ | Valor total de entrega . |
| `order_detail.totals.charges.service_fee` _integer_ | Valor do serviço Rappi |
| `order_detail.totals.other_totals` _array of objects_ | Outras taxas incluídas no pedido. |
| `order_detail.totals.other_totals.tip` _integer_ | Gorjeta para o entregador. |
| `order_detail.totals.other_totals.total_rappi_pay` _integer_ | Valor total pagado por Rappi Pay. |
| `order_detail.totals.other_totals.total_rappi_credits` _integer_ | Valor total pagado por Rappi Créditos . |
| `order_detail.items` _array of objects_ | Propriedades dos artigos do pedido. |
| `order_detail.items.sku` _string_ | SKU do artigo no cardápio. O partner dá o SKU ao artigo. |
| `order_detail.items.id` _string_ | Identificador do artigo no pedido. |
| `order_detail.items.name` _string_ | Nome do artigo no pedido. |
| `order_detail.items.type` _string_, _enumerable_ | Tipo de artigo. Opções disponíveis: `product`, ou `topping`. |
| `order_detail.items.comments` _array_ | Comentários do cliente para um produto. |
| `order_detail.items.price` _integer_ | Valor do produto unitário sem descontos. |
| `order_detail.items.quantity` _integer_ | Quantidade especificada de um artigo no pedido. |
| `order_detail.items.subitems` _array of objects_ | Propriedades de subartigos no pedido. |
| `order_detail.items.subitems.sku` _string_ | SKU do subartigo no cardápio. O partner dá o SKU ao subartigo. |
| `order_detail.items.subitems.id` _string_ | Identificador que o Rappi dá ao artigo. |
| `order_detail.items.subitems.name` _string_ | Nome do subartigo do pedido. |
| `order_detail.items.subitems.type` _string_, _enumerable_ | Tipo de subartigo do pedido. Opções disponíveis: `product`, ou `topping`. |
| `order_detail.items.subitems.price` _integer_ | Preço unitário do subartigo sem desconto |
| `order_detail.items.subitems.quantity` _integer_ | Quantidade especificada do subartigo no pedido. |
| `order_detail.delivery_discount` _integer_ | Propriedades dos descontos na entrega do pedido. |
| `order_detail.delivery_discount.total_percentage_discount` _integer_ | Porcentagem de desconto na entrega do pedido. |
| `order_detail.delivery_discount.total_value_discount` _integer_ | Valor total de desconto no pedido. |
| `order_detail.customer` _array of objects_ | Propriedades do usuário do Rappi que criou o pedido. Somente são enviados quando o método de entrega é `marketplace` ou se se solicita que o Rappi envie estas informações |
| `order_detail.customer.first_name` _string_ | Nome do usuário do Rappi que criou o pedido. |
| `order_detail.customer.last_name` _string_ | Sobrenome do usuário do Rappi que criou o pedido. |
| `order_detail.customer.phone_number` _string_ | Telefone do usuário do Rappi que criou o pedido. |
| `order_detail.customer.document_number` _string_ | Documento do usuário do Rappi que criou o pedido. |
| `order_detail.customer.user_type` _string_ | Se o usuário é VIP, o valor `USER_VIP` é enviado. Para o resto dos usuários, este campo não é enviado. |
| `order_detail.store` _array of objects_ | Propriedades da loja que prepara o pedido. |
| `order_detail.store.internal_id` _string_ | Identificador interno que o Rappi dá à loja. |
| `order_detail.store.external_id` _string_ | Identificador da integração que o Rappi dá à loja. |
| `order_detail.store.name` _string_ | Nome da loja que prepara o pedido. |
| `order_detail.discounts.value` _integer_ | Valor do desconto. |
| `order_detail.discounts.description` _string_ | Mensagem explicativa do desconto. |
| `order_detail.discounts.title` _string_ | Nome do desconto. |
| `order_detail.discounts.product_id` _integer_ | ID do produto que recebe o desconto. |
| `order_detail.discounts.sku` _string_ | SKU do produto que recebe o desconto. |
| `order_detail.discounts.type` _string_ | Indica o tipo de desconto. |
| `order_detail.discounts.raw_value` _number_, _nullable_ | Valor configurado na oferta antes de aplicá-lo ao pedido. `value_type` indica como lê-lo quando aplicável; há tipos em que `raw_value` não é interpretável, então não baseie cálculos nele. Pode ser `null`. Para calcular valores, use `value`, `amount_by_rappi` e `amount_by_partner`. |
| `order_detail.discounts.value_type` _string_, _nullable_ | Como ler `raw_value`. Os valores mais frequentes são `percentage` e `value`. A lista não é fechada: não a valide. Pode chegar `null` ou vazio (`""`) nos descontos que não são interpretados segundo um tipo, por exemplo `mark_down`; trate os dois casos da mesma forma. |
| `order_detail.discounts.max_value` _number_, _nullable_ | Valor máximo em moeda a ser descontado. É `null` quando o desconto não tem limite. |
| `order_detail.discounts.is_pro_reward_coupon` _boolean_, _nullable_ | `true` se o desconto for um cupom Pro Rewards, `false` se for um cupom regular e `null` quando o desconto não for um cupom. |
| `order_detail.discounts.is_pro_cashback` _boolean_, _nullable_ | `true` se a linha corresponder a RappiCréditos PRO Cashback; `null` (não `false`) em qualquer outro desconto. Um pedido pode trazer **várias** linhas marcadas: chega uma por oferta de origem, e se uma oferta for cofinanciada ela contribui com duas linhas, uma por pagador. Todas compartilham `title` e `type`, portanto esse par não identifica uma oferta nem serve para agrupar. O custo do parceiro é a soma de `amount_by_partner` de todas as linhas com `is_pro_cashback: true`. |
| `order_detail.discounts.includes_toppings` _boolean_ | Indica se o desconto é subtraído do total do produto com acompanhamentos, ou não. |
| `order_detail.discounts.percentage_by_rappi` _integer_ | Porcentagem do desconto assumido pelo Rappi. |
| `order_detail.discounts.percentage_by_partners` _integer_ | Porcentagem do desconto assumido pelo partner. |
| `order_detail.discounts.amount_by_rappi` _integer_ | Valor do desconto assumido pelo Rappi. |
| `order_detail.discounts.amount_by_partner` _integer_ | Valor do desconto assumido pelo partner. |
| `order_detail.discounts.discount_product_units` _integer_ | Quantidade de produtos aos quais se aplicou o desconto. |
| `order_detail.discounts.discount_product_unit_value` _integer_ | Valor do desconto por unidade de produto. |
| `order_detail.vendors` _array of objects_ | Vendors associados ao pedido. Array vazio (`[]`) quando o pedido não tem vendor. |
| `order_detail.vendors.id` _integer_ | Identificador interno do vendor. |
| `order_detail.vendors.type` _string_, _enumerable_ | Tipo do vendor. Opções disponíveis: `tuweb` (pedido originado do WhatsApp). |
| `order_detail.vendors.vendor_id` _string_ | Identificador externo do vendor. |
| `order_detail.vendors.flow_type` _string_ | Tipo de fluxo associado ao vendor. |

## GET orders status sent

Use este endpoint para obter uma lista com os novos pedidos em status SENT para as lojas do partner autenticado.

### URL do Endpoint

Utilize esta URL para fazer uma solicitação com este endpoint:

`https://{COUNTRY_DOMAIN}/api/v2/restaurants-integrations-public-api/orders/status/sent`

`{COUNTRY_DOMAIN}`: Este é o domínio do seu país no Rappi. [Veja os demais domínios por país.](https://dev-portal.rappi.com/pt/api-reference/content/#dominios)

### Propriedades do Endpoint

Este recurso tem as propriedades a seguir:

|  |  |
| --- | --- |
| Formato de resposta | `JSON` |
| Requerimentos de autenticação | Token |

### Parámetros

Este endpoint aceita os seguintes parâmetros opcionais:

| Parámetro | Descrição |
| --- | --- |
| `{storeId}` | Retorna apenas pedidos com status `SENT` de uma loja |

### Códigos de Resposta

Estes são os possíveis códigos de resposta neste endpoint:

### Exemplo de Solicitação

Este é um exemplo de uma solicitação de API usando este endpoint:

`GET https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders/status/sent`

> Este é um exemplo de solicitação:

```
URL url = new URL("https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders/status/sent");

HttpURLConnection connection = (HttpURLConnection) url.openConnection();
connection.setRequestMethod("GET");
connection.setRequestProperty("User-Agent", "Mozilla/5.0");
connection.setRequestProperty("Content-Type", "application/json");
connection.setRequestProperty("Accept", "application/json");
connection.setRequestProperty("x-authorization", "Bearer YOUR_TOKEN");

try (BufferedReader br = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
  StringBuilder response = new StringBuilder();
  String responseLine;
  while ((responseLine = br.readLine()) != null) {
    response.append(responseLine.trim());
  }
  System.out.println("Response body: " + response.toString());
}
System.out.println("Response Code : " + connection.getResponseCode());
```

### Exemplo de Resposta

> Este é um exemplo de resposta:

```
[
  {
    "order_detail": {
      "order_id": "392625",
      "delivery_operation_type": "turbo",
      "cooking_time": 10,
      "min_cooking_time": 5,
      "max_cooking_time": 20,
      "created_at": "2019-04-10T11:12:57.000Z",
      "delivery_method": "delivery",
      "payment_method": "cc",
      "delivery_information": {
        "city": "Ciudad de México",
        "complete_address": "Nombre de la calle 5050. Barrio. 12345. Ciudad De México",
        "street_number": "5050",
        "neighborhood": "Barrio",
        "complement": "Portón verde",
        "postal_code": "12345",
        "street_name": "Nombre de la calle",
        "has_reverse_geocoding_result": true,
        "match_original_address": true,
        "match_geocoding_address": true
      },
      "billing_information": {
        "address": "148  Davis Court",
        "billing_type": "Bill",
        "document_number": "32432342",
        "document_type": "DNI",
        "email": "client@gmail.com",
        "name": "John Doe",
        "phone": "43333222"
      },
      "totals": {
        "total_products": 204000,
        "total_discounts": 173685,
        "total_order": 204180,
        "total_to_pay": 0,
        "discount_by_support": 0,
        "charges": {
          "shipping": 50,
          "service_fee": 100
        },
        "other_totals": {
          "tip": 30,
          "total_rappi_pay": 0,
          "total_rappi_credits": 0
        }
      },
      "items": [
        {
          "sku": "1234",
          "id": "2089918083",
          "name": "Chicken and Apple Salad",
          "type": "PRODUCT",
          "comments": "No vinegar",
          "price": 28900,
          "quantity": 3,
          "subitems": [
            {
              "sku": "11",
              "id": "10005260",
              "name": "Burrata Cheese",
              "type": "TOPPING",
              "price": 13500,
              "quantity": 1
            }
          ]
        },
        {
          "id": "2089918082",
          "name": "Seafood Salad",
          "comments": "",
          "price": 34900,
          "quantity": 2,
          "subitems": [
            {
              "id": "9928277",
              "name": "With white vinaigrette",
              "price": 0,
              "quantity": 1
            },
            {
              "id": "10005257",
              "name": "Ricotta Cheese",
              "price": 3500,
              "quantity": 1
            }
          ]
        }
      ],
      "delivery_discount": {
        "total_percentage_discount": 100,
        "total_value_discount": 50
      },
      "discounts": [
        {
          "value": 7600,
          "description": "Envío gratis",
          "title": "Envío gratis",
          "product_id": null,
          "sku": null,
          "type": "shipping",
          "raw_value": 100,
          "value_type": "percentage",
          "max_value": null,
          "is_pro_reward_coupon": null,
          "is_pro_cashback": null,
          "includes_toppings": false,
          "percentage_by_rappi": 100,
          "percentage_by_partners": 0,
          "amount_by_rappi": 7600,
          "amount_by_partner": 0,
          "discount_product_units": 0,
          "discount_product_unit_value": null
        },
        {
          "value": 100,
          "description": "Disfruta de 20% de descuento en productos seleccionados.",
          "title": "Disfruta de 20% de descuento en productos seleccionados.",
          "product_id": 2089918082,
          "sku": 2089918082,
          "type": "offer_by_product",
          "raw_value": 20,
          "value_type": "percentage",
          "max_value": null,
          "is_pro_reward_coupon": null,
          "is_pro_cashback": null,
          "includes_toppings": false,
          "percentage_by_rappi": 0,
          "percentage_by_partners": 100,
          "amount_by_rappi": 0,
          "amount_by_partner": 100,
          "discount_product_units": 1,
          "discount_product_unit_value": 100
        }
      ],
      "vendors": [
        {
          "id": 100200300,
          "type": "tuweb",
          "vendor_id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
          "flow_type": "ai-agent"
        }
      ]
    },
    "customer": {
      "first_name": "John",
      "last_name": "Doe",
      "phone_number": "3163535",
      "document_number": "34545678",
      "user_type": "USER_VIP"
    },
    "store": {
      "internal_id": "30000011",
      "external_id": "123445",
      "name": "Store 1"
    }
  }
]
```

A tabela abaixo descreve os objetos dentro da resposta de exemplo:

| Campo | Descrição |
| --- | --- |
| `order_detail` _array of objects_ | Propriedades dos detalhes do pedido. |
| `order_detail.order_id` _string_ | Identificador do pedido. |
| `order_detail.delivery_operation_type` _string_ | Identificador do tipo de pedido: tipo turbo ou tipo regular. |
| `order_detail.cooking_time` _integer_ | Tempo de preparo previsto do pedido. |
| `order_detail.min_cooking_time` _integer_ | Tempo mínimo de preparo em minutos para o pedido. |
| `order_detail.max_cooking_time` _integer_ | Tempo máximo de preparo em minutos para o pedido. |
| `order_detail.created_at` _string_ | Data de criação do pedido. |
| `order_detail.place_at` _string_ | Data e hora para a qual o cliente agendou o pedido, no horário local da loja (`yyyy-MM-dd HH:mm:ss`). Opcional — presente apenas em pedidos agendados; ausente nos demais. |
| `order_detail.delivery_method` _string_, _enumerable_ | Método de entrega do pedido. Opções disponíveis: `delivery`,`marketplace`, `pickup`. |
| `order_detail.payment_method` _string_, _enumerable_ | Metodo de pagamento do pedido. Opções disponíveis: `rappi_pay`, `cc`, `cash`, `paypal`, `edenred`, `webpay`, `masterpass`, `dc`, `pos_terminal`, `elo`, `sodexo`, `vale_r`, `ticket_r`, `alelo`, `visa_checkout`,`google_pay`, `apple_pay`, `rappicorp`, `PSE`, `PIX`, `unknown`. |
| `order_detail.delivery_information` _object_ | Propriedades do endereço de entrega. |
| `order_detail.delivery_information.city` _string_ | Cidade do endereço de entrega |
| `order_detail.delivery_information.complete_address` _string_ | Endereço de entrega com todos os campos. Para pedidos `marketplace` no MX segue o formato postal mexicano `{street_name} {street_number}, {neighborhood}, {postal_code} {city}` (p. ex. `Av. Insurgentes Sur 1602, Crédito Constructor, 03940 Ciudad de México`); os componentes ausentes são omitidos junto com o separador. |
| `order_detail.delivery_information.street_number` _string_ | Rua |
| `order_detail.delivery_information.neighborhood` _string_ | Bairro do endereço de entrega |
| `order_detail.delivery_information.complement` _string_ | Informação adicional do endereço de entrega |
| `order_detail.delivery_information.postal_code` _string_ | CEP do endereço |
| `order_detail.delivery_information.street_name` _string_ | Nome da rua do endereço de entrega |
| `order_detail.delivery_information.lat` _string_ | Latitude do endereço de entrega, como string. Sempre presente em pedidos `marketplace` no MX (omitida apenas quando o pedido não traz coordenadas); em qualquer outro pedido, apenas quando a geolocalização está habilitada para a loja. |
| `order_detail.delivery_information.lng` _string_ | Longitude do endereço de entrega, como string. Sempre presente em pedidos `marketplace` no MX (omitida apenas quando o pedido não traz coordenadas); em qualquer outro pedido, apenas quando a geolocalização está habilitada para a loja. |

**Campos obrigatórios de `delivery_information` por país**

A tabela a seguir especifica quais campos são obrigatórios por país. Campos marcados com `✓` são obrigatórios para aquele país. Campos marcados com `-` não são obrigatórios para aquele país.

> `lat` e `lng` não estão incluídos nesta tabela: para pedidos `marketplace` no MX estão sempre presentes (omitidos apenas quando o pedido não traz coordenadas); em qualquer outro pedido só são incluídos quando a geolocalização está habilitada para a loja. `street_shorcut` (BR, PE) tem um typo conhecido — o 't' ausente de "shortcut" é intencional e mantido por estabilidade da API. `address` (CL, AR, Outros) está deprecado; use `complete_address` no lugar.

| Campo | CL | AR | BR | MX | PE | CO | Outros |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `city` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `neighborhood` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `postal_code` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `complete_address` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `complement` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `has_reverse_geocoding_result` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `match_original_address` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `match_geocoding_address` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `street_name` | ✓ | ✓ | ✓ | ✓ | ✓ | - | - |
| `street_number` | ✓ | ✓ | ✓ | ✓ | ✓ | - | - |
| `description` | ✓ | ✓ | - | - | - | - | ✓ |
| `district` | ✓ | - | - | - | - | - | - |
| `address`_(obsoleto)_ | ✓ | ✓ | - | - | - | - | ✓ |
| `street_shorcut` | - | - | ✓ | - | ✓ | - | - |
| `federal_unit` | - | - | ✓ | - | - | - | - |
| `complete_main_street` | - | - | - | - | - | ✓ | - |
| `complete_main_street_number` | - | - | - | - | - | ✓ | - |
| `main_street_number_or_name` | - | - | - | - | - | ✓ | - |
| `main_street_type` | - | - | - | - | - | ✓ | - |
| `main_street_prefix` | - | - | - | - | - | ✓ | - |
| `main_street_prefix_letter` | - | - | - | - | - | ✓ | - |
| `main_street_number_letter` | - | - | - | - | - | ✓ | - |
| `main_street_quadrant` | - | - | - | - | - | ✓ | - |
| `complete_complementary_street` | - | - | - | - | - | ✓ | - |
| `complementary_street_without_meter` | - | - | - | - | - | ✓ | - |
| `complementary_street_number` | - | - | - | - | - | ✓ | - |
| `complementary_street_letter` | - | - | - | - | - | ✓ | - |
| `complementary_street_quadrant` | - | - | - | - | - | ✓ | - |
| `complementary_street_prefix` | - | - | - | - | - | ✓ | - |
| `complementary_street_prefix_letter` | - | - | - | - | - | ✓ | - |
| `meter` | - | - | - | - | - | ✓ | - |

| Campo | Descrição |
| --- | --- |
| `order_detail.billing_information` _array of objects_ | Propriedades de faturação do pagamento . |
| `order_detail.billing_information.address` _string_ | Endereço de entrega do pedido. |
| `order_detail.billing_information.billing_type` _string_ | Tipo de pagamento do pedido. |
| `order_detail.billing_information.document_number` _string_ | Número de documento do cliente. |
| `order_detail.billing_information.document_type` _string_ | Tipo de documento do cliente. |
| `order_detail.billing_information.email` _string_ | E-mail estabelecido para receber informações de faturamento. |
| `order_detail.billing_information.name` _string_ | Nome estabelecido para faturamento. |
| `order_detail.billing_information.phone` _string_ | Telefone estabelecido para faturamento. |
| `order_detail.totals` _array of objects_ | Propriedades do valor total do pedido. |
| `order_detail.totals.total_products` _integer_ | Total dos produtos sem descontos. |
| `order_detail.totals.total_discounts` _integer_ | Total de produtos com desconto no pedido. |
| `order_detail.totals.total_order` _integer_ | Valor total recebida pelo restaurante. Quando o método de entrega é `marketplace` este campo inclui gorjetas e taxas de entrega. Para outras formas de entrega, este campo contém apenas o valor total de todos os produtos. Em todos os casos, este campo inclui os descontos assumidos pelo restaurante. |
| `order_detail.totals.total_to_pay` _integer_ | Total que o cliente paga ao entregador. Aplicado apenas quando o método de entrega é `marketplace` ou `pickup`, e o pagamento é feito em: `cash`. |
| `order_detail.totals.discount_by_support` _integer_ | Desconto dado ao cliente pela equipe de suporte do Rappi. |
| `order_detail.totals.charges` _array of objects_ | Propriedades de taxas adicionais do pedido . |
| `order_detail.totals.charges.shipping` _integer_ | Valor total de entrega . |
| `order_detail.totals.charges.service_fee` _integer_ | Valor do serviço Rappi |
| `order_detail.totals.other_totals` _array of objects_ | Outras taxas incluídas no pedido. |
| `order_detail.totals.other_totals.tip` _integer_ | Gorjeta para o entregador. |
| `order_detail.totals.other_totals.total_rappi_pay` _integer_ | Valor total pagado por Rappi Pay. |
| `order_detail.totals.othet_totals.total_rappi_credits` _integer_ | Valor total pagado por Rappi Créditos . |
| `order_detail.items` _array of objects_ | Propriedades dos artigos do pedido. |
| `order_detail.items.sku` _string_ | SKU do artigo no cardápio. O partner dá o SKU ao artigo. |
| `order_detail.items.id` _string_ | Identificador do artigo no pedido. |
| `order_detail.items.name` _string_ | Nome do artigo no pedido. |
| `order_detail.items.type` _string_, _enumerable_ | Tipo de artigo. Opções disponíveis: `product`, ou `topping`. |
| `order_detail.items.comments` _array_ | Comentários do cliente para um produto. |
| `order_detail.items.price` _integer_ | Valor do produto unitário sem descontos. |
| `order_detail.items.quantity` _integer_ | Quantidade especificada de um artigo no pedido. |
| `order_detail.items.subitems` _array of objects_ | Propriedades de subartigos no pedido. |
| `order_detail.items.subitems.sku` _string_ | SKU do subartigo no cardápio. O partner dá o SKU ao subartigo. |
| `order_detail.items.subitems.id` _string_ | Identificador que o Rappi dá ao artigo. |
| `order_detail.items.subitems.name` _string_ | Nome do subartigo do pedido. |
| `order_detail.items.subitems.type` _string_, _enumerable_ | Tipo de subartigo do pedido. Opções disponíveis: `product`, ou `topping`. |
| `order_detail.items.subitems.price` _integer_ | Preço unitário do subartigo sem desconto |
| `order_detail.items.subitems.quantity` _integer_ | Quantidade especificada do subartigo no pedido. |
| `order_detail.delivery_discount` _integer_ | Propriedades dos descontos na entrega do pedido. |
| `order_detail.delivery_discount.total_percentage_discount` _integer_ | Porcentagem de desconto na entrega do pedido. |
| `order_detail.delivery_discount.total_value_discount` _integer_ | Valor total de desconto no pedido. |
| `order_detail.customer` _array of objects_ | Propriedades do usuário do Rappi que criou o pedido. Somente são enviados quando o método de entrega é `marketplace` ou se se solicita que o Rappi envie estas informações |
| `order_detail.customer.first_name` _string_ | Nome do usuário do Rappi que criou o pedido. |
| `order_detail.customer.last_name` _string_ | Sobrenome do usuário do Rappi que criou o pedido. |
| `order_detail.customer.phone_number` _string_ | Telefone do usuário do Rappi que criou o pedido. |
| `order_detail.customer.document_number` _string_ | Documento do usuário do Rappi que criou o pedido. |
| `order_detail.customer.user_type` _string_ | Se o usuário é VIP, o valor `USER_VIP` é enviado. Para o resto dos usuários, este campo não é enviado. |
| `order_detail.store` _array of objects_ | Propriedades da loja que prepara o pedido. |
| `order_detail.store.internal_id` _string_ | Identificador interno que o Rappi dá à loja. |
| `order_detail.store.external_id` _string_ | Identificador da integração que o Rappi dá à loja. |
| `order_detail.store.name` _string_ | Nome da loja que prepara o pedido. |
| `order_detail.discounts.value` _integer_ | Valor do desconto. |
| `order_detail.discounts.description` _string_ | Mensagem explicativa do desconto. |
| `order_detail.discounts.title` _string_ | Nome do desconto. |
| `order_detail.discounts.product_id` _integer_ | ID do produto que recebe o desconto. |
| `order_detail.discounts.sku` _string_ | SKU do produto que recebe o desconto. |
| `order_detail.discounts.type` _string_ | Indica o tipo de desconto. |
| `order_detail.discounts.raw_value` _number_, _nullable_ | Valor configurado na oferta antes de aplicá-lo ao pedido. `value_type` indica como lê-lo quando aplicável; há tipos em que `raw_value` não é interpretável, então não baseie cálculos nele. Pode ser `null`. Para calcular valores, use `value`, `amount_by_rappi` e `amount_by_partner`. |
| `order_detail.discounts.value_type` _string_, _nullable_ | Como ler `raw_value`. Os valores mais frequentes são `percentage` e `value`. A lista não é fechada: não a valide. Pode chegar `null` ou vazio (`""`) nos descontos que não são interpretados segundo um tipo, por exemplo `mark_down`; trate os dois casos da mesma forma. |
| `order_detail.discounts.max_value` _number_, _nullable_ | Valor máximo em moeda a ser descontado. É `null` quando o desconto não tem limite. |
| `order_detail.discounts.is_pro_reward_coupon` _boolean_, _nullable_ | `true` se o desconto for um cupom Pro Rewards, `false` se for um cupom regular e `null` quando o desconto não for um cupom. |
| `order_detail.discounts.is_pro_cashback` _boolean_, _nullable_ | `true` se a linha corresponder a RappiCréditos PRO Cashback; `null` (não `false`) em qualquer outro desconto. Um pedido pode trazer **várias** linhas marcadas: chega uma por oferta de origem, e se uma oferta for cofinanciada ela contribui com duas linhas, uma por pagador. Todas compartilham `title` e `type`, portanto esse par não identifica uma oferta nem serve para agrupar. O custo do parceiro é a soma de `amount_by_partner` de todas as linhas com `is_pro_cashback: true`. |
| `order_detail.discounts.includes_toppings` _boolean_ | Indica se o desconto é subtraído do total do produto com acompanhamentos, ou não. |
| `order_detail.discounts.percentage_by_rappi` _integer_ | Porcentagem do desconto assumido pelo Rappi. |
| `order_detail.discounts.percentage_by_partners` _integer_ | Porcentagem do desconto assumido pelo partner. |
| `order_detail.discounts.amount_by_rappi` _integer_ | Valor do desconto assumido pelo Rappi. |
| `order_detail.discounts.amount_by_partner` _integer_ | Valor do desconto assumido pelo partner. |
| `order_detail.discounts.discount_product_units` _integer_ | Quantidade de produtos aos quais se aplicou o desconto. |
| `order_detail.discounts.discount_product_unit_value` _integer_ | Valor do desconto por unidade de produto. |
| `order_detail.vendors` _array of objects_ | Vendors associados ao pedido. Array vazio (`[]`) quando o pedido não tem vendor. |
| `order_detail.vendors.id` _integer_ | Identificador interno do vendor. |
| `order_detail.vendors.type` _string_, _enumerable_ | Tipo do vendor. Opções disponíveis: `tuweb` (pedido originado do WhatsApp). |
| `order_detail.vendors.vendor_id` _string_ | Identificador externo do vendor. |
| `order_detail.vendors.flow_type` _string_ | Tipo de fluxo associado ao vendor. |

## PUT orders/{orderId}/take/{cookingTime}

Use este endpoint para aceitar um pedido para que a loja comece a prepara-lo.

### URL do Endpoint

Utilize esta URL para fazer uma solicitação com este endpoint:

`https://{COUNTRY_DOMAIN}/api/v2/restaurants-integrations-public-api/orders/{orderId}/take/{cookingTime}`

*   `{COUNTRY_DOMAIN}`: Este é o domínio do seu país no Rappi. [Veja os demais domínios por país.](https://dev-portal.rappi.com/pt/api-reference/content/#dominios)
*   `{orderId}`: Este é o identificador do pedido.
*   `{cookingTime}`: Este é o novo tempo de preparação do pedido. Pode-se deixar este campo vazio para manter o tempo de preparação por padrão.

### Propriedades do Endpoint

Este recurso tem as propriedades a seguir:

|  |  |
| --- | --- |
| Formato de resposta | `JSON` |
| Requerimentos de autenticação | Token |

### Parámetros

Este endpoint não permite parâmetros adicionais..

### Códigos de Resposta

Estes são os possíveis códigos de resposta neste endpoint:

### Exemplo de Solicitação

Este é um exemplo de uma solicitação de API usando este endpoint:

`PUT https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders/392625/take/20`

> Este é um exemplo de solicitação:

```
final Integer orderId = 392625;
final Integer cookingTime = 20;

URL url = new URL(String.format("https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders/%s/take/%s", orderId, cookingTime));

HttpURLConnection connection = (HttpURLConnection) url.openConnection();
connection.setRequestMethod("PUT");
connection.setRequestProperty("User-Agent", "Mozilla/5.0");
connection.setRequestProperty("Content-Type", "application/json");
connection.setRequestProperty("Accept", "application/json");
connection.setRequestProperty("x-authorization", "Bearer YOUR_TOKEN");
connection.setDoOutput(true);

System.out.println("Response Code : " + connection.getResponseCode());
```

### Exemplo de Resposta

Este endpoint gera apenas um código de status.

## PUT orders/{orderId}/reject

Use este endpoint para recusar um pedido.

### URL do Endpoint

Utilize esta URL para fazer uma solicitação com este endpoint:

`https://{COUNTRY_DOMAIN}/api/v2/restaurants-integrations-public-api/orders/{orderId}/reject`

*   `{COUNTRY_DOMAIN}`: Este é o domínio do seu país no Rappi. [Veja os demais domínios por país.](https://dev-portal.rappi.com/pt/api-reference/content/#dominios)
*   `{orderId}`: Este é o identificador do pedido.

### Propriedades do Endpoint

Este recurso tem as propriedades a seguir:

|  |  |
| --- | --- |
| Formato de resposta | `JSON` |
| Requerimentos do _body_ para solicitações | `JSON` |
| Requerimentos de autenticação | Token |

### Parámetros

| Nombre | Requerido | Descrição |
| --- | --- | --- |
| `orderId` _string_ | `requerido` | Recusa um pedido em específico. |
| `items_ids` _array of string_ | `opcional` | Lista dos IDs dos itens com erro. Aqui, o rappi id é enviado |
| `items_skus` _array of string_ | `opcional` | Lista de skus dos itens com erros. Aqui, o sku é enviado |
| `cancel_type` _string_ _enumerable_ | `requerido` | Enum: `"ITEM_WRONG_PRICE"`, `"ITEM_NOT_FOUND"`, `"ITEM_OUT_OF_STOCK"`, `"ORDER_MISSING_INFORMATION"`, `"ORDER_MISSING_ADDRESS_INFORMATION"`, `"ORDER_TOTAL_INCORRECT"` |

### Códigos de Resposta

Estes são os possíveis códigos de resposta neste endpoint:

### Exemplo de Solicitação

Este é um exemplo de uma solicitação de API usando este endpoint:

`PUT https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders/392625/reject`

> Este é um exemplo de solicitação:

```
{
  "reason": "The order has invalid items"
}
```

> Este é um exemplo de solicitação de itens com erros:

```
{
  "reason": "The order has invalid items",
  "cancel_type": "ITEM_NOT_FOUND",
  "items_skus": ["sku1", "sku2"]
}
```

```
final Integer orderId = 3320025;

URL url = new URL(String.format("https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders/%s/reject", orderId));

HttpURLConnection connection = (HttpURLConnection) url.openConnection();
connection.setRequestMethod("PUT");
connection.setRequestProperty("User-Agent", "Mozilla/5.0");
connection.setRequestProperty("Content-Type", "application/json");
connection.setRequestProperty("Accept", "application/json");
connection.setRequestProperty("x-authorization", "Bearer YOUR_TOKEN");
connection.setDoOutput(true);

String jsonInputString = "{\"reason\":\"The order has invalid items\"}";

try (OutputStream os = connection.getOutputStream()) {
  byte[] input = jsonInputString.getBytes(StandardCharsets.UTF_8);
  os.write(input, 0, input.length);
}

System.out.println("Response Code : " + connection.getResponseCode());
```

A tabela abaixo descreve os atributos que o `JSON` da sua solicitação requer:

| Atributos | Requerido | Descrição |
| --- | --- | --- |
| `reason` _string_ | `requerido` | Razão pela qual um pedido foi recusado |

### Exemplo de Solicitação

Este endpoint retorna apenas um código de resposta.

## POST orders/{orderId}/ready-for-pickup

Use este endpoint para notificar o entregador no app do Rappi de que o pedido está pronto para entrega. Ao realizar a primeira solicitação, se não houver um entregador atribuído, o sistema acelerará o processo de atribuição; se um entregador já estiver atribuído, uma notificação será enviada a ele e o status do pedido mudará para READY_FOR_PICKUP. Na segunda solicitação, se o entregador já estiver atribuído, uma nova notificação será enviada ao entregador atribuído.

### URL do Endpoint

Utilize esta URL para fazer uma solicitação com este endpoint:

`https://{COUNTRY_DOMAIN}/api/v2/restaurants-integrations-public-api/orders/{orderId}/ready-for-pickup`

*   `{COUNTRY_DOMAIN}`: Este é o domínio do seu país no Rappi. [Veja os demais domínios por país.](https://dev-portal.rappi.com/pt/api-reference/content/#dominios)
*   `{orderId}`: Este es el identificador de la orden.

### Propriedades do Endpoint

Este recurso tem as propriedades a seguir:

|  |  |
| --- | --- |
| Formato de resposta | `JSON` |
| Requerimentos de autenticação | Token |

### Parámetros

Este endpoint no permite parámetros adicionales.

Important

Para evitar o uso indevido do endpoint, reservamo-nos o direito de revogar o acesso dos clientes que o utilizem de forma inadequada. Por isso, após três solicitações, o sistema deixará de executar ações adicionais, e qualquer tentativa posterior será considerada uso inadequado do endpoint.

### Códigos de Resposta

Estes são os possíveis códigos de resposta neste endpoint:

### Exemplo de Solicitação

Este é um exemplo de uma solicitação de API usando este endpoint:

`POST https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders/392625/ready-for-pickup`

> Este é um exemplo de solicitação:

```
final Integer orderId = 392625;

URL url = new URL(String.format("https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders/%s/ready-for-pickup", orderId));

HttpURLConnection connection = (HttpURLConnection) url.openConnection();
connection.setRequestMethod("POST");
connection.setRequestProperty("User-Agent", "Mozilla/5.0");
connection.setRequestProperty("Content-Type", "application/json");
connection.setRequestProperty("Accept", "application/json");
connection.setRequestProperty("x-authorization", "Bearer YOUR_TOKEN");

System.out.println("Response Code : " + connection.getResponseCode());
```

### Exemplo de Resposta

Este endpoint regresa unicamente un código de respuesta.

## GET orders/{orderId}/events

Usa este endpoint para para obtener las últimas actualizaciones de una orden.

### URL do Endpoint

Utiliza esta URL para hacer llamadas con este endpoint:

`https://{COUNTRY_DOMAIN}/api/v2/restaurants-integrations-public-api/orders/{orderId}/events`

*   `{COUNTRY_DOMAIN}`: Este é o domínio do seu país no Rappi. [Veja os demais domínios por país.](https://dev-portal.rappi.com/pt/api-reference/content/#dominios)
*   `{orderId}`: Este é o identificador do pedido.

### Propriedades do Endpoint

Este recurso tem as propriedades a seguir:

|  |  |
| --- | --- |
| Formato de resposta | `JSON` |
| Requerimentos de autenticação | Token |

### Exemplo de Solicitação

Este é um exemplo de uma solicitação de API usando este endpoint:

`GET https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders/392625/events`

> Este é um exemplo de solicitação:

```
final Integer orderId = 392625;

URL url = new URL(String.format("https://microservices.dev.rappi.com/api/v2/restaurants-integrations-public-api/orders/%s/events", orderId));

HttpURLConnection connection = (HttpURLConnection) url.openConnection();
connection.setRequestMethod("GET");
connection.setRequestProperty("User-Agent", "Mozilla/5.0");
connection.setRequestProperty("Content-Type", "application/json");
connection.setRequestProperty("Accept", "application/json");
connection.setRequestProperty("x-authorization", "Bearer YOUR_TOKEN");

try (BufferedReader br = new BufferedReader(new InputStreamReader(connection.getInputStream(), StandardCharsets.UTF_8))) {
  StringBuilder response = new StringBuilder();
  String responseLine;
  while ((responseLine = br.readLine()) != null) {
    response.append(responseLine.trim());
  }
  System.out.println("Response body: " + response.toString());
}
System.out.println("Response Code : " + connection.getResponseCode());
```

### Códigos de Resposta

Estes são os possíveis códigos de resposta neste endpoint:

### Exemplo de Resposta

> Este é um exemplo de resposta:

```
[
  {
    "event": "canceled_with_charge",
    "event_time": "2020-05-28T12:31:12.501Z",
    "additional_information": {}
  },
  {
    "event": "taken_visible_order",
    "event_time": "2020-05-28T12:30:12.501Z",
    "additional_information": {
      "eta_to_store": "15"
    }
  }
]
```

A tabela abaixo descreve os objetos dentro da resposta de exemplo: Tempo estimado de chegada do entregador à loja

| Campo | Descrição |
| --- | --- |
| `event` _string_ | Último evento do pedido. |
| `event_time` _string_ | Horário do evento. Formato: _yyyy-MM-dd_'T'_HH:mm:ss.SSS_'Z'. |
| `additional_information` _array of objects_ | Informação adicional do pedido. Seu formato pode variar dependendo do evento. |
| `additional_information.eta_to_store` _string_ | Tempo estimado de chegada do entregador à loja. |
