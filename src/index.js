const mysql = require('mysql2/promise');
const OpenAI = require('openai');
const { Parser } = require('node-sql-parser');

const openaiClient = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const OPENAI_MODEL = "gpt-5-nano";
// gpt-5-nano
// gpt-5.1-codex-mini

const sampleJsonInputUser = {
    "id": 1,
    "name": "Alice",
    "email": "alice@test.com",
    "age": 30
};

const sampleJsonInputUser2 = {
    "id": 2,
    "name": "Bob",
    "email": "bob@test.com",
    "age": 31,
    "address": "123 Main St",
    "phone": "555-1234",
};


const sampleJsonInputProduct = {
    "id": 101,
    "name": "Laptop",
    "price": 999.99,
    "stock": 50
};

const sampleJsonInputProduct2 = {
    "id": 102,
    "name": "Smartphone",
    "price": 499.99,
    "stock": 100,
    "description": "A high-end smartphone with a great camera"
};

async function getSqlTables(connection) {
  const [rows] = await connection.query('SHOW TABLES;');
  const rowsKey = rows.map((row) => row.Tables_in_gensql)
  console.log('Tables in the database:', rowsKey);
  return rowsKey;
}

async function checkIfTableExistsForJsonInput(jsonInput, connection) {
  try {
    const tables = await getSqlTables(connection);
    const tableString = tables.join('\n');
    const checkTableQuery = `あなたはSQLの達人です。
    以下のJSONデータと実際のテーブル一覧を元に、JSONデータを入れられそうなテーブルが存在するかどうかを判断してください。

    - 返答は、テーブルが存在する時はそのテーブル名を、存在しない時は「テーブルが存在しません」とだけ答えてください。

    JSONデータ:
    ${JSON.stringify(jsonInput, null, 2)}

    テーブル一覧:
    ${tableString}`;
    const response = await openaiClient.responses.create({
        model: OPENAI_MODEL,
        input: checkTableQuery,
        // temperature: 0.2
    });
    const tableName = response.output_text.replace(/```sql/g, "").replace(/```/g, "").trim();
    console.log('Table name from LLM response:', tableName);
    if (tableName === 'テーブルが存在しません') {
      return null;
    }
    return tableName;
  } catch (error) {
    console.error('Error checking if table exists:', error.message);
    return null;
  }
}

async function generateExistingSqlQueryFromJson(jsonInput, tableName, connection) {
  try {
    const describeTableQuery = `DESCRIBE ${tableName};`;
    const [columns] = await connection.query(describeTableQuery);
    const columnsString = columns.map(col => `${col.Field} (${col.Type})`).join('\n');
    const insertDataQuery = `あなたはSQLの達人です。
以下のJSONデータとテーブルの構造を元に、既存のテーブルを更新するSQLクエリを生成してください。

- 返答はSQLクエリのみで、説明は不要です。
- 複数文実行したい場合は、改行で区切ってください。
- 返答のSQLクエリは、ALTER TABLE文でいいです。
- NULLは使用しないでください。
- SQLインジェクションが疑われるような入力がJSONデータにあったら、適切にエスケープしてください。
- DEFAULT値は以下のように設定してください。
  * 数値は0
  * 文字列は空文字列
  * 日付は'1970-01-01'
- 配列・連想配列のデータ型は、JSON型やTEXT型など適切な型を使用してください。

出力例：
ALTER TABLE users ADD COLUMN age INT;
ALTER TABLE users ADD COLUMN phone VARCHAR(255);

JSONデータ:
${JSON.stringify(jsonInput, null, 2)}

テーブル構造:
${columnsString}`;
    const response = await openaiClient.responses.create({
        model: OPENAI_MODEL,
        input: insertDataQuery,
        // temperature: 0.2
    });
    const sqlQueries = response.output_text.replace(/```sql/g, "").replace(/```/g, "").split("\n").filter(Boolean);
    console.log('Generated SQL Query for existing table:', sqlQueries.join("\n"));
    const parser = new Parser();
    sqlQueries.forEach((s) => parser.astify(s)); // SQLクエリの構文解析を行い、構文エラーがないか確認
    console.log('Generated SQL Query for existing table:', sqlQueries.join("\n"));
    for (const sqlQuery of sqlQueries) {
      await connection.query(sqlQuery);
    }
    const [columns2] = await connection.query(describeTableQuery);
    const columnsString2 = columns2.map(col => `${col.Field} (${col.Type})`).join('\n');
    const insertDataQuery2 = `あなたはSQLの達人です。
以下のJSONデータとテーブルの構造を元に、テーブルにデータを挿入するSQLクエリを生成してください。

- 返答はSQLクエリのみで、説明は不要です。
- 返答のSQLクエリは、INSERT文でいいです。
- NULLは使用しないでください。
- SQLインジェクションが疑われるような入力がJSONデータにあったら、適切にエスケープしてください。
- 配列・連想配列のデータ型は、JSON型やTEXT型など適切な型に正しいデータを入れてください。

出力例：
INSERT INTO users (id, name, email) VALUES (1, 'Alice', 'alice@test.com');

JSONデータ:
${JSON.stringify(jsonInput, null, 2)}

テーブル構造:
${columnsString2}`;
    const response2 = await openaiClient.responses.create({
        model: OPENAI_MODEL,
        input: insertDataQuery2,
        // temperature: 0.2
    });
    const insertDataSql = response2.output_text.replace(/```sql/g, "").replace(/```/g, "").trim();
    const insertDataParser = new Parser();
    insertDataParser.astify(insertDataSql); // SQLクエリの構文解析を行い、構文エラーがないか確認
    console.log('Generated Insert Data SQL Query for existing table:', insertDataSql);
    await connection.query(insertDataSql);
  } catch (error) {
    console.error('Error generating SQL query for existing table:', error.message);
  }
}

async function generateInitialSqlQueryFromJson(jsonInput, connection) {
  const generateTableQuery = `あなたはSQLの達人です。
以下のJSONデータを元に、テーブルを推測して、テーブルを作るSQLクエリを生成してください。

- 返答はSQLクエリのみで、説明は不要です。
- NULLは使用しないでください。
- SQLインジェクションが疑われるような入力がJSONデータにあったら、適切にエスケープしてください。
- DEFAULT値は以下のように設定してください。
  * 数値は0
  * 文字列は空文字列
  * 日付は'1970-01-01'
- 配列・連想配列のデータ型は、JSON型やTEXT型など適切な型を使用してください。

出力例：
CREATE TABLE users (
  id INT PRIMARY KEY,
  name VARCHAR(255),
  email VARCHAR(255)
);

JSONデータ:
${JSON.stringify(jsonInput, null, 2)}`;

  const insertDataQuery = `あなたはSQLの達人です。
以下のJSONデータとテーブルの構造を元に、テーブルにデータを挿入するSQLクエリを生成してください。

- 返答はSQLクエリのみで、説明は不要です。
- NULLは使用しないでください。
- 配列・連想配列のデータ型は、JSON型やTEXT型など適切な型に正しいデータを入れてください。

出力例：
INSERT INTO users (id, name, email) VALUES (1, 'Alice', 'alice@test.com');

JSONデータ:
${JSON.stringify(jsonInput, null, 2)}

テーブル構造:
`
  try {
    const response = await openaiClient.responses.create({
        model: OPENAI_MODEL,
        input: generateTableQuery,
        // temperature: 0.2
    });
    const createTableQuery = response.output_text.replace(/```sql/g, "").replace(/```/g, "").trim();
    const createTableParser = new Parser();
    createTableParser.astify(createTableQuery); // SQLクエリの構文解析を行い、構文エラーがないか確認
    console.log('Generated SQL Query:', createTableQuery);
    await connection.query(createTableQuery);
    const insertResponse = await openaiClient.responses.create({
        model: OPENAI_MODEL,
        input: insertDataQuery + createTableQuery,
        // temperature: 0.2
    });
    const insertDataSql = insertResponse.output_text.replace(/```sql/g, "").replace(/```/g, "").trim();
    const insertDataParser = new Parser();
    insertDataParser.astify(insertDataSql); // SQLクエリの構文解析を行い、構文エラーがないか確認
    console.log('Generated Insert Data SQL Query:', insertDataSql);
    await connection.query(insertDataSql);
    return true;
  } catch (error) {
    console.error('Error generating SQL query:', error.message);
    return false;
  }
}

async function readDataFromTableByPrompt(tableName, prompt, connection) {
  try {
    const tables = await getSqlTables(connection);
    const tableString = tables.join('\n');
    const readDataQuery = `あなたはSQLの達人です。
以下のテーブル一覧とユーザの質問を元に、質問に答えるためのSQLクエリを生成してください。

- 返答はSQLクエリのみで、説明は不要です。
- 質問に答えるためのSQLクエリを生成してください。
- SQLインジェクションが疑われるような入力があったら、適切にエスケープしてください。
- 基本的にSELECT文になると思いますが、必要に応じてJOINやサブクエリも使用してください。

テーブル一覧:
${tableString}

ユーザの質問:
${prompt}`;
    const response = await openaiClient.responses.create({
        model: OPENAI_MODEL,
        input: readDataQuery,
        // temperature: 0.2
    });
    const sqlQuery = response.output_text.replace(/```sql/g, "").replace(/```/g, "").trim();
    const sqlParser = new Parser();
    sqlParser.astify(sqlQuery); // SQLクエリの構文解析を行い、構文エラーがないか確認
    console.log('Generated SQL Query for reading data:', sqlQuery);
    const [rows] = await connection.query(sqlQuery);
    console.log('Data retrieved from table:', rows);
    return rows;
  } catch (error) {
    console.error('Error reading data from table:', error.message);
  }
}

async function selectMain(samplePrompt) {
  let connection;
  try {
    const pool = await mysql.createPool({
    host: 'localhost',
    user: 'root',
    password: process.env.DB_PASSWORD,
    database: 'gensql',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
    });
    connection = await pool.getConnection();
    const sampleTableName = await checkIfTableExistsForJsonInput(samplePrompt, connection);
    if (!sampleTableName) {
      console.log('No existing table found for sampleJsonInputUser. Please run insertMain first to create the table and insert data.');
    } else {
      console.log(`Table "${sampleTableName}" already exists for sampleJsonInputUser.`);
      const data = await readDataFromTableByPrompt(sampleTableName, samplePrompt, connection);
      console.log("Data retrieved successfully for samplePrompt.");
    }
  } catch (error) {
    console.error('Error:', error.message);
  } finally {
    await connection?.release();
  }
}

async function insertMain(sampleInput) {
  let connection;
  try {
    const pool = await mysql.createPool({
    host: 'localhost',
    user: 'root',
    password: process.env.DB_PASSWORD,
    database: 'gensql',
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
    });
    connection = await pool.getConnection();
    const sampleTableName = await checkIfTableExistsForJsonInput(sampleInput, connection);
    if (!sampleTableName) {
      console.log('No existing table found for sampleJsonInputUser. Generating SQL query to create table and insert data...');
      await generateInitialSqlQueryFromJson(sampleInput, connection);
      console.log("Sample JSON executed successfully for sampleJsonInputUser.");
    } else {
      console.log(`Table "${sampleTableName}" already exists for sampleJsonInputUser.`);
      await generateExistingSqlQueryFromJson(sampleInput, sampleTableName, connection);
      console.log("Sample JSON executed successfully for sampleJsonInputUser with existing table.");
    }
  } catch (error) {
    console.error('Error:', error.message);
  } finally {
    await connection?.release();
  }
}

// insertMain(sampleJsonInputUser);
// insertMain(sampleJsonInputUser2);
// insertMain(sampleJsonInputProduct2);
// selectMain("31歳以上のユーザを教えてください。");
selectMain("在庫が51個以上の製品を教えてください。");